// Locally authored DSH Screen 0.1.0. Only list and capture over private stdio.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Storage.Streams.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <iostream>
#include <map>
#include <algorithm>
#include <mutex>
#include <thread>
#include <condition_variable>
#include <chrono>
#include <sstream>
#include <iomanip>
#include <vector>
#include <winrt/Windows.Foundation.Collections.h>

using namespace winrt;
using namespace winrt::Windows::Data::Json;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;
using namespace winrt::Windows::Graphics::Imaging;
using namespace winrt::Windows::Storage::Streams;
using namespace winrt::Windows::Security::Cryptography;

static JsonValue text(std::wstring const& s) { return JsonValue::CreateStringValue(s); }
static JsonValue number(double n) { return JsonValue::CreateNumberValue(n); }
static void require(bool ok, char const* code) { if (!ok) throw std::runtime_error(code); }
static std::wstring uuid() { GUID g; check_hresult(CoCreateGuid(&g)); wchar_t s[40]; StringFromGUID2(g,s,40); return s; }
static std::wstring utc() {
    SYSTEMTIME t; GetSystemTime(&t); wchar_t b[32];
    swprintf_s(b,L"%04u-%02u-%02uT%02u:%02u:%02u.%03uZ",t.wYear,t.wMonth,t.wDay,t.wHour,t.wMinute,t.wSecond,t.wMilliseconds); return b;
}
static uint64_t processStart(DWORD pid) {
    HANDLE h=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid); if (!h) return 0;
    FILETIME a,b,c,d; bool ok=GetProcessTimes(h,&a,&b,&c,&d); CloseHandle(h);
    return ok ? (uint64_t(a.dwHighDateTime)<<32)|a.dwLowDateTime : 0;
}
static void desktopAvailable() {
    auto h=OpenInputDesktop(0,FALSE,DESKTOP_READOBJECTS); require(h!=nullptr,"DESKTOP_UNAVAILABLE");
    wchar_t name[256]{}; DWORD size=0; bool ok=GetUserObjectInformationW(h,UOI_NAME,name,sizeof(name),&size); CloseDesktop(h);
    require(ok && _wcsicmp(name,L"Default")==0,"DESKTOP_UNAVAILABLE");
}
struct Target { std::wstring id,kind,label,device; HWND hwnd{}; HMONITOR monitor{}; DWORD pid{},tid{}; uint64_t start{}; RECT rect{}; bool primary{}; GraphicsCaptureItem item{nullptr}; };
static std::mutex targetMutex;
static std::map<std::wstring,Target> targets;
static HWINEVENTHOOK destroyHook{};
static DWORD pumpThread{};
static thread_local char const* captureStage="REQUEST";
static void CALLBACK destroyed(HWINEVENTHOOK,DWORD,HWND hwnd,LONG object,LONG child,DWORD,DWORD) {
    if (object!=OBJID_WINDOW || child!=CHILDID_SELF) return;
    std::lock_guard lock(targetMutex);
    for(auto i=targets.begin();i!=targets.end();) { if(i->second.hwnd==hwnd) i=targets.erase(i); else ++i; }
}
static std::vector<Target> displays() {
    std::vector<Target> out;
    require(EnumDisplayMonitors(nullptr,nullptr,[](HMONITOR h,HDC,LPRECT,LPARAM p)->BOOL {
        MONITORINFOEXW info{}; info.cbSize=sizeof(info);
        if(GetMonitorInfoW(h,&info)) {
            Target t; t.kind=L"display"; t.monitor=h; t.device=info.szDevice; t.label=info.szDevice; t.rect=info.rcMonitor; t.primary=(info.dwFlags&MONITORINFOF_PRIMARY)!=0;
            reinterpret_cast<std::vector<Target>*>(p)->push_back(t);
        } return TRUE;
    },reinterpret_cast<LPARAM>(&out)),"DISPLAY_ENUMERATION_FAILED");
    require(!out.empty() && out.size()<=8,"DISPLAY_COUNT_UNSUPPORTED"); return out;
}
static bool sameDisplay(Target const& a,Target const& b) {
    return a.monitor==b.monitor && a.device==b.device && EqualRect(&a.rect,&b.rect) && a.primary==b.primary;
}
static JsonObject describe(Target const& t) {
    JsonObject j; j.SetNamedValue(L"id",text(t.id)); j.SetNamedValue(L"kind",text(t.kind)); j.SetNamedValue(L"label",text(t.label));
    if(t.kind==L"window") {
        j.SetNamedValue(L"windowKey",text(std::to_wstring(reinterpret_cast<uintptr_t>(t.hwnd))+L"-"+std::to_wstring(t.start)));
        j.SetNamedValue(L"foreground",JsonValue::CreateBooleanValue(t.hwnd==GetForegroundWindow()));
    }
    if(t.kind==L"window") j.SetNamedValue(L"minimized",JsonValue::CreateBooleanValue(IsIconic(t.hwnd)!=FALSE));
    else { j.SetNamedValue(L"width",number(t.rect.right-t.rect.left)); j.SetNamedValue(L"height",number(t.rect.bottom-t.rect.top)); j.SetNamedValue(L"primary",JsonValue::CreateBooleanValue(t.primary)); }
    return j;
}
static JsonObject listTargets() {
    desktopAvailable(); std::lock_guard lock(targetMutex); targets.clear(); JsonArray ds,ws;
    for(auto t:displays()) { t.id=L"display_"+uuid(); targets.emplace(t.id,t); ds.Append(describe(t)); }
    std::vector<Target> windows;
    require(EnumWindows([](HWND h,LPARAM p)->BOOL {
        if(!IsWindowVisible(h) || GetWindowTextLengthW(h)==0) return TRUE;
        DWORD cloaked=0; if(SUCCEEDED(DwmGetWindowAttribute(h,DWMWA_CLOAKED,&cloaked,sizeof(cloaked))) && cloaked) return TRUE;
        wchar_t title[1025]{}; GetWindowTextW(h,title,1025);
        Target t; t.kind=L"window"; t.hwnd=h; t.label=title; t.tid=GetWindowThreadProcessId(h,&t.pid); t.start=processStart(t.pid);
        // Inaccessible process identity must not produce an unsafe capture target.
        if(t.tid && t.start) reinterpret_cast<std::vector<Target>*>(p)->push_back(t);
        return TRUE;
    },reinterpret_cast<LPARAM>(&windows)),"WINDOW_ENUMERATION_FAILED");
    require(windows.size()<=512,"TOO_MANY_WINDOWS");
    for(auto t:windows) {
        t.id=L"window_"+uuid();
        // Bind the capture item now, never recreate it from a potentially recycled HWND.
        // Item creation does not start capture. Unsupported targets remain listable.
        try { auto f=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>(); check_hresult(f->CreateForWindow(t.hwnd,guid_of<GraphicsCaptureItem>(),put_abi(t.item))); } catch(...) {}
        targets.emplace(t.id,t); ws.Append(describe(t));
    }
    JsonObject r; r.SetNamedValue(L"displays",ds); r.SetNamedValue(L"windows",ws); r.SetNamedValue(L"listedAt",text(utc()));
    LASTINPUTINFO input{sizeof(LASTINPUTINFO)}; if(GetLastInputInfo(&input)) r.SetNamedValue(L"idleSeconds",number((GetTickCount()-input.dwTime)/1000));
    r.SetNamedValue(L"idLifetime",text(L"Until the next list, target destruction/topology change, or helper expiry. Inaccessible process identities are omitted.")); return r;
}
static void validate(Target const& t) {
    desktopAvailable();
    if(t.kind==L"window") {
        { std::lock_guard lock(targetMutex); require(targets.count(t.id)!=0,"STALE_TARGET"); }
        DWORD pid; DWORD tid=GetWindowThreadProcessId(t.hwnd,&pid);
        require(IsWindow(t.hwnd) && tid==t.tid && pid==t.pid && processStart(pid)==t.start,"STALE_TARGET");
        require(!IsIconic(t.hwnd),"WINDOW_MINIMIZED"); require(IsWindowVisible(t.hwnd),"WINDOW_NOT_VISIBLE");
    } else { bool found=false; for(auto const& d:displays()) if(sameDisplay(t,d)) found=true; require(found,"DISPLAY_CHANGED"); }
}
static IDirect3DDevice device() {
    com_ptr<ID3D11Device> native; com_ptr<ID3D11DeviceContext> context;
    check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,native.put(),nullptr,context.put()));
    auto dxgi=native.as<IDXGIDevice>(); com_ptr<IInspectable> inspectable;
    check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(),inspectable.put())); return inspectable.as<IDirect3DDevice>();
}
// Only awareness captures bind the listed title to the frame.
struct ChangedTitle { std::wstring observed; };
static void checkListedTitle(Target const& t) {
    wchar_t current[1026]{};
    int n=GetWindowTextW(t.hwnd,current,1026);
    require(n>0 && n<=1024,"WINDOW_TITLE_UNAVAILABLE");
    if(t.label!=current) throw ChangedTitle{current};
}
static JsonObject capture(Target const& t, bool guarded,bool overview) {
    captureStage="PREFLIGHT";
    validate(t); require(GraphicsCaptureSession::IsSupported(),"CAPTURE_UNSUPPORTED");
    auto factory=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>(); GraphicsCaptureItem item{nullptr};
    if(t.kind==L"window") { require(bool(t.item),"WINDOW_CAPTURE_UNAVAILABLE"); item=t.item; }
    else check_hresult(factory->CreateForMonitor(t.monitor,guid_of<GraphicsCaptureItem>(),put_abi(item)));
    auto size=item.Size(); require(size.Width>0 && size.Height>0 && size.Width<=8192 && size.Height<=8192 && int64_t(size.Width)*size.Height<=64000000,"IMAGE_DIMENSIONS_UNSUPPORTED");
    captureStage="DEVICE"; auto dev=device();
    captureStage="FRAME_POOL"; auto pool=Direct3D11CaptureFramePool::CreateFreeThreaded(dev,DirectXPixelFormat::B8G8R8A8UIntNormalized,1,size);
    captureStage="SESSION";
    auto session=pool.CreateCaptureSession(item);
    Direct3D11CaptureFrame frame{nullptr};
    // All callback-owned state is shared so callbacks already dispatched remain safe on timeout.
    struct FrameState { std::mutex mutex; std::condition_variable ready; Direct3D11CaptureFrame frame{nullptr}; bool done=false; };
    auto state=std::make_shared<FrameState>();
    auto event=pool.FrameArrived([state](auto const& sender,auto const&) noexcept {
        try { auto f=sender.TryGetNextFrame(); std::lock_guard lock(state->mutex); if(f && !state->done && !state->frame) { state->frame=f; state->ready.notify_one(); } } catch(...) {}
    });
    try {
        captureStage="START"; if(guarded) checkListedTitle(t); session.StartCapture();
        { std::unique_lock lock(state->mutex); bool got=state->ready.wait_for(lock,std::chrono::seconds(8),[&]{return bool(state->frame);}); state->done=true; require(got,"CAPTURE_TIMEOUT"); frame=state->frame; }
        auto stamp=utc(); auto actual=frame.ContentSize();
        require(actual.Width==size.Width && actual.Height==size.Height,"TARGET_RESIZED");
        captureStage="PIXEL_COPY"; auto bitmap=SoftwareBitmap::CreateCopyFromSurfaceAsync(frame.Surface()).get();
        // Reject unexpected padded/resized surfaces rather than exposing stale margins.
        require(bitmap.PixelWidth()==size.Width && bitmap.PixelHeight()==size.Height,"SURFACE_SIZE_MISMATCH");
        captureStage="ENCODE"; InMemoryRandomAccessStream stream; auto encoder=BitmapEncoder::CreateAsync(BitmapEncoder::PngEncoderId(),stream).get();
        encoder.SetSoftwareBitmap(bitmap);
        auto width=size.Width,height=size.Height;
        if(overview && (width>960 || height>960)) {
            const double scale=960.0/(width>height?width:height);
            width=std::max(1,static_cast<int>(width*scale));height=std::max(1,static_cast<int>(height*scale));
            encoder.BitmapTransform().ScaledWidth(width);encoder.BitmapTransform().ScaledHeight(height);
        }
        encoder.FlushAsync().get(); bitmap.Close();
        require(stream.Size()>0 && stream.Size()<=20*1024*1024,"IMAGE_TOO_LARGE");
        DataReader reader(stream.GetInputStreamAt(0)); reader.LoadAsync(static_cast<uint32_t>(stream.Size())).get(); auto bytes=reader.ReadBuffer(static_cast<uint32_t>(stream.Size()));
        validate(t);
        JsonObject result=describe(t); result.SetNamedValue(L"capturedAt",text(stamp)); result.SetNamedValue(L"width",number(width)); result.SetNamedValue(L"height",number(height));
        result.SetNamedValue(L"mediaType",text(L"image/png")); result.SetNamedValue(L"data",JsonValue::CreateStringValue(CryptographicBuffer::EncodeToBase64String(bytes)));
        if(guarded) checkListedTitle(t);
        pool.FrameArrived(event); session.Close(); frame.Close(); pool.Close(); dev.Close(); return result;
    } catch(...) { { std::lock_guard lock(state->mutex); state->done=true; } pool.FrameArrived(event); session.Close(); if(frame) frame.Close(); pool.Close(); dev.Close(); throw; }
}
static std::wstring errorCode() {
    try { throw; } catch(hresult_error const& e) { std::wstringstream s; s<<L"CAPTURE_"<<to_hstring(captureStage).c_str()<<L"_OS_ERROR_"<<std::hex<<uint32_t(e.code().value); return s.str(); }
    catch(std::exception const& e) { return to_hstring(e.what()).c_str(); } catch(...) { return L"INTERNAL_ERROR"; }
}
static void exactKeys(JsonObject const& o,std::initializer_list<std::wstring> keys) {
    for(auto const& pair:o) { bool found=false; for(auto const& key:keys) if(pair.Key()==key) found=true; require(found,"INVALID_ARGUMENTS"); }
}
static JsonObject request(JsonObject const& q) {
    auto op=q.GetNamedString(L"op"); exactKeys(q,{L"requestId",L"op",L"target"});
    if(op==L"list") { require(!q.HasKey(L"target"),"INVALID_ARGUMENTS"); return listTargets(); }
    bool guarded=op==L"capture_listed_window";
    bool overview=op==L"overview";
    require(overview || guarded || op==L"capture","UNKNOWN_OPERATION"); auto arg=q.GetNamedObject(L"target"); exactKeys(arg,{L"kind",L"id"}); auto kind=arg.GetNamedString(L"kind");
    require(!overview || kind==L"all_displays","INVALID_TARGET");
    require(!guarded || kind==L"window","INVALID_TARGET");
    std::vector<Target> selected;
    if(kind==L"all_displays") { require(!arg.HasKey(L"id"),"INVALID_ARGUMENTS"); selected=displays(); for(auto& t:selected) t.id=L"display_"+uuid(); }
    else { require(kind==L"window" || kind==L"display","INVALID_TARGET"); auto id=std::wstring(arg.GetNamedString(L"id")); std::lock_guard lock(targetMutex); require(targets.count(id)!=0,"STALE_TARGET"); auto t=targets.at(id); require(t.kind==kind,"INVALID_TARGET"); selected.push_back(t); }
    JsonArray images,errors;
    for(auto const& t:selected) { try { images.Append(capture(t,guarded,overview)); }
        catch(ChangedTitle const& change) {
            JsonObject e; e.SetNamedValue(L"code",text(L"WINDOW_TITLE_CHANGED")); e.SetNamedValue(L"observedTitle",text(change.observed)); errors.Append(e);
        } catch(...) { JsonObject e=describe(t); e.SetNamedValue(L"code",text(errorCode())); errors.Append(e); } }
    JsonObject result; result.SetNamedValue(L"images",images); result.SetNamedValue(L"errors",errors); result.SetNamedValue(L"status",text(errors.Size()?(images.Size()?L"partial":L"error"):L"ok"));
    result.SetNamedValue(L"simultaneous",JsonValue::CreateBooleanValue(false)); return result;
}
int main() {
    init_apartment(apartment_type::multi_threaded); SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    std::mutex m; std::condition_variable cv; bool started=false;
    std::thread pump([&] {
        init_apartment(apartment_type::multi_threaded); MSG msg; PeekMessageW(&msg,nullptr,0,0,PM_NOREMOVE); pumpThread=GetCurrentThreadId();
        destroyHook=SetWinEventHook(EVENT_OBJECT_DESTROY,EVENT_OBJECT_DESTROY,nullptr,destroyed,0,0,WINEVENT_OUTOFCONTEXT);
        { std::lock_guard lock(m); started=true; } cv.notify_one();
        while(GetMessageW(&msg,nullptr,0,0)>0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
        if(destroyHook) UnhookWinEvent(destroyHook);
    });
    { std::unique_lock lock(m); cv.wait(lock,[&]{return started;}); }
    if(!destroyHook) { PostThreadMessageW(pumpThread,WM_QUIT,0,0); pump.join(); return 2; }
    // No files, sockets, command execution or ambient environment data in protocol.
    std::string line;
    while(std::getline(std::cin,line)) {
        if(line.size()>4096) break;
        JsonObject output; hstring id;
        try { auto q=JsonObject::Parse(to_hstring(line)); id=q.GetNamedString(L"requestId"); require(id.size()<=80,"INVALID_ARGUMENTS"); output=request(q); }
        catch(...) { output.SetNamedValue(L"status",text(L"error")); output.SetNamedValue(L"code",text(errorCode())); }
        output.SetNamedValue(L"requestId",JsonValue::CreateStringValue(id)); std::cout<<to_string(output.Stringify())<<std::endl;
    }
    PostThreadMessageW(pumpThread,WM_QUIT,0,0); pump.join(); return 0;
}
