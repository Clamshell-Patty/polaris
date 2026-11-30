using System;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class PolarisWindow : Form
{
    readonly WebView2 web = new WebView2();
    readonly PpisPanel ppis = new PpisPanel(Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..")));
    readonly ToolStripStatusLabel status = new ToolStripStatusLabel();
    readonly string ui = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "ui"));
    System.Diagnostics.Process inspectorWorker;
    string inspectorUrl;
    bool openingInspector;
    async Task OpenInspector() {
        if(openingInspector)return;
        openingInspector=true;
        try {
            if(inspectorWorker==null || inspectorWorker.HasExited || inspectorUrl==null) {
                if(inspectorWorker!=null){inspectorWorker.StandardInput.Close();inspectorWorker.Dispose();}
                string root=Path.GetFullPath(Path.Combine(ui,"..",".."));
                string runtime=Environment.GetEnvironmentVariable("POLARIS_PPIS_RUNTIME") ?? Path.Combine(root,".private","ppis","runtime");
                var start=new System.Diagnostics.ProcessStartInfo(Path.Combine(runtime,".venv","Scripts","python.exe"),"-B -u \""+Path.Combine(root,"ppis","inspector","server.py")+"\" --desktop");
                start.UseShellExecute=false;start.CreateNoWindow=true;start.RedirectStandardInput=true;start.RedirectStandardOutput=true;
                start.EnvironmentVariables["PYTHONPATH"]=Path.Combine(runtime,"asuna","python");
                inspectorWorker=System.Diagnostics.Process.Start(start);
                inspectorUrl=await inspectorWorker.StandardOutput.ReadLineAsync();
            }
            Uri dest;
            if(!Uri.TryCreate(inspectorUrl,UriKind.Absolute,out dest)||dest.Scheme!="http"||dest.Host!="127.0.0.1"||!dest.Fragment.StartsWith("#desktop="))throw new Exception("Inspector failed to start.");
            await web.ExecuteScriptAsync("document.getElementById('inspectorFrame').src="+new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(inspectorUrl));
        } catch(Exception ex){status.Text="Inspector: "+ex.Message;}
        finally{openingInspector=false;}
    }
    string target = "https://polaris.local/index.html";
    readonly Timer monitorTimer = new Timer();
    readonly NotifyIcon tray=new NotifyIcon();
    string consoleSource="lifecycle";
    string actionOutput="";
    bool exitRequested;
    bool readingMonitor;
    DateTime overviewRead=DateTime.MinValue;
    public PolarisWindow()
    {
        Text = "Polaris";
        Width = 1600; Height = 1000; MinimumSize = new Size(1000, 650);
        BackColor = Color.Black;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        web.Dock = DockStyle.Fill;
        ppis.Visible=false; Controls.Add(web);
        tray.Icon=Icon;tray.Text="Polaris";
        var trayMenu=new ContextMenuStrip();
        trayMenu.Items.Add("Show Polaris",null,delegate {ShowFromTray();});
        trayMenu.Items.Add("Settings",null,delegate {ShowFromTray();ShowSettings();});
        trayMenu.Items.Add("Exit Polaris",null,delegate {ExitPolaris();});
        tray.ContextMenuStrip=trayMenu;
        tray.DoubleClick+=delegate {ShowFromTray();};
        FormClosing+=delegate(object sender,FormClosingEventArgs e){
            if(!exitRequested && e.CloseReason==CloseReason.UserClosing && CloseToTray()){
                e.Cancel=true;tray.Visible=true;Hide();
            }
        };
        Shown += Initialize;
        monitorTimer.Interval=1500;
        monitorTimer.Tick+=async delegate {await RefreshMonitor();};
        FormClosed+=delegate {tray.Visible=false;tray.Dispose();if(inspectorWorker!=null){inspectorWorker.StandardInput.Close();inspectorWorker.Dispose();}monitorTimer.Dispose();ppis.Dispose();};
    }
    async void ShowSettings(){if(web.CoreWebView2!=null)await web.ExecuteScriptAsync("showSettings('settings');");}
    async Task ShowConsole(string text)
    {
        actionOutput=text;
        if(web.CoreWebView2!=null)await web.ExecuteScriptAsync("window.polarisConsole && window.polarisConsole("+new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(text)+");");
    }
    async Task LifecycleCommand(string action)
    {
        // Stop All is confirmed in the page by two clicks; Stop Polaris keeps this dialog.
        if(action=="StopPolaris" && MessageBox.Show(this,LifecyclePanel.StopMessage(action),"Stop Polaris",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes)return;
        consoleSource="lifecycle";
        await web.ExecuteScriptAsync("document.getElementById('consoleSource').value='lifecycle';window.polarisConsoleSource();");
        try{await Task.Run(()=>{LifecyclePanel.EnsureControl(Path.GetFullPath(Path.Combine(ui,"..","..")));LifecyclePanel.Request(action);});await ShowConsole(action+" requested");}
        catch(Exception ex){actionOutput=ex.Message;}
        await ShowConsole(actionOutput);
    }
    bool CloseToTray()
    {
        try {
            var file=Path.GetFullPath(Path.Combine(ui,"..","..",".private","desktop-settings.json"));
            if(!File.Exists(file))return false;
            var values=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(file));
            return values.ContainsKey("closeToTray") && values["closeToTray"] is bool && (bool)values["closeToTray"];
        }catch{return false;}
    }
    internal void ExitPolaris(){exitRequested=true;Close();}
    internal void ShowFromTray(){Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;tray.Visible=false;Activate();}
    async Task RefreshMonitor()
    {
        if(readingMonitor || !web.Visible || web.CoreWebView2==null || web.Source==null || web.Source.Host!="polaris.local")return;
        readingMonitor=true;
        string json="{\"available\":false}";
        try {
            json=await Task.Run(()=>{
                var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091/api/monitor");
                request.Proxy=null;request.Timeout=3500;
                using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();
            });
        } catch {}
        try {
            if(!IsDisposed && web.CoreWebView2!=null && web.Source.Host=="polaris.local")await web.ExecuteScriptAsync("window.polarisMetrics && window.polarisMetrics("+json+");");
        } catch {}
        if(DateTime.UtcNow-overviewRead>TimeSpan.FromSeconds(10)){
            overviewRead=DateTime.UtcNow;
            string overview="{\"available\":false}";
            try {overview=await Task.Run(()=>{
                var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091/api/overview");
                request.Proxy=null;request.Timeout=4000;
                using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();
            });}catch{}
            try{if(!IsDisposed && web.CoreWebView2!=null && web.Source.Host=="polaris.local")await web.ExecuteScriptAsync("window.polarisOverview && window.polarisOverview("+overview+");");}catch{}
        }
        try {
            string output;
            if(consoleSource=="lifecycle"){
                string raw=await Task.Run(()=>LifecyclePanel.Request(null));
                var state=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(raw);
                await web.ExecuteScriptAsync("window.polarisStartup && window.polarisStartup("+raw+");");
                output=state["stage"]+"\r\n"+(state["error"]??"")+"\r\n"+new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(state["details"]);
            }else{
                int index=consoleSource=="Memory"?0:consoleSource=="Assembly"?1:2;
                output=await Task.Run(()=>consoleSource=="phone"?PhoneConnection.ReadLog():PpisPanel.ReadLog(Path.GetFullPath(Path.Combine(ui,"..","..")),index));
            }
            await web.ExecuteScriptAsync("window.polarisConsole && window.polarisConsole("+new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(actionOutput+"\r\n\r\n"+output)+");");
        }catch(Exception ex){actionOutput="Console unavailable: "+ex.Message;}
        readingMonitor=false;
    }
    static bool Allowed(string value)
    {
        Uri u;
        if (!Uri.TryCreate(value, UriKind.Absolute, out u)) return false;
        return (u.Scheme == "https" && u.Host == "polaris.local" && u.IsDefaultPort)
            || (u.Scheme == "http" && u.Host == "127.0.0.1" && (u.Port == 3080 || u.Port == 3091 || u.Port == 8080));
    }
    void Navigate(string address)
    {
        ppis.Visible=false; web.Visible=true; target = address;
        if (web.CoreWebView2 != null) web.CoreWebView2.Navigate(address);
    }
    void OpenDsh(){ApplicationAction("openDsh");}
    bool applicationBusy;
    async void ApplicationAction(string action)
    {
        if(applicationBusy)return;
        if((action.StartsWith("stop")||action=="restartDsh") && MessageBox.Show(this,(action=="restartDsh"?"Restart DSH":"Stop "+(action=="stopDsh"?"DSH":"Strata"))+"? Active requests may be interrupted.","Stop component",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes)return;
        applicationBusy=true;
        status.Text=action+" requested...";await ShowConsole(status.Text);
        try {
            await Task.Run(()=>{
                LifecyclePanel.EnsureControl(Path.GetFullPath(Path.Combine(ui,"..","..")));
                var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091/api/applications");
                request.Proxy=null;request.Timeout=5000;request.Method="POST";request.ContentType="application/json";
                request.Headers["Origin"]="http://127.0.0.1:3091";
                var bytes=Encoding.UTF8.GetBytes("{\"action\":\""+action+"\",\"confirmInterrupt\":true}");request.ContentLength=bytes.Length;
                using(var stream=request.GetRequestStream())stream.Write(bytes,0,bytes.Length);
                try{using(var response=request.GetResponse()){} }
                catch(WebException ex){if(ex.Response!=null)using(var reader=new StreamReader(ex.Response.GetResponseStream()))throw new Exception(reader.ReadToEnd());throw;}
            });
            status.Text=action+" queued with existing launcher; readiness will update on the dashboard."; overviewRead=DateTime.MinValue;
        }catch(Exception ex){status.Text="Component action failed: "+ex.Message;}
        finally{applicationBusy=false;}
        await ShowConsole(status.Text);
    }
    bool checkingStatus;
    async Task CheckStatus()
    {
        if(checkingStatus)return;
        checkingStatus=true;string error=null;
        try {
            await web.ExecuteScriptAsync("window.polarisCheckingStatus && window.polarisCheckingStatus();");
            string root=Path.GetFullPath(Path.Combine(ui,"..",".."));
            await Task.Run(()=>LifecyclePanel.EnsureControl(root));
            string lifecycle=await Task.Run(()=>LifecyclePanel.Request(null));
            var operation=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(lifecycle);
            if(operation.ContainsKey("busy") && operation["busy"] is bool && (bool)operation["busy"])throw new InvalidOperationException("Wait for the current Start or Stop operation to finish before checking status.");
            string receipt=await LifecyclePanel.ControllerRequest(root,"checkStatus");
            overviewRead=DateTime.MinValue;await RefreshMonitor();
            await ShowConsole("Status check completed.\r\n"+receipt);
        }catch(Exception ex){error=ex.Message;}
        checkingStatus=false;
        try {
            if(error!=null)await ShowConsole("Status check failed: "+error);
            if(!IsDisposed && web.CoreWebView2!=null)await web.ExecuteScriptAsync("window.polarisStatusChecked && window.polarisStatusChecked("+new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(error)+");");
        }catch{}
    }
    async void Initialize(object sender, EventArgs args)
    {
        try {
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Polaris", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, data);
            await web.EnsureCoreWebView2Async(env);
            web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
            web.CoreWebView2.Settings.IsWebMessageEnabled = true;
            web.CoreWebView2.WebMessageReceived += async delegate(object s, CoreWebView2WebMessageReceivedEventArgs e) {
                Uri source;
                if(!Uri.TryCreate(e.Source,UriKind.Absolute,out source) || source.Scheme!="https" || source.Host!="polaris.local" || !source.IsDefaultPort)return;
                string command;try{command=e.TryGetWebMessageAsString();}catch{return;}
                if(command.StartsWith("dsh-bounds:") && source.AbsolutePath=="/index.html")DshBounds(command.Substring(11));
                else if(command=="dsh-refresh" && source.AbsolutePath=="/index.html")OpenEmbeddedDsh(true);
                else if(command=="open-inspector" && source.AbsolutePath=="/index.html")await OpenInspector();
                else if(command=="start-polaris")await LifecycleCommand("Start");
                else if(command=="stop-polaris")await LifecycleCommand("StopPolaris");
                else if(command=="stop-all")await LifecycleCommand("StopAll");
                else if(command=="cancel-polaris")await LifecycleCommand("Cancel");
                else if(command=="check-polaris")await LifecycleCommand("Check");
                else if((command=="memory-sea:load" || command=="memory-sea:refresh") && source.AbsolutePath=="/index.html")await LoadMemorySea(command=="memory-sea:refresh");
                else if(command=="exit-polaris")ExitPolaris();
                else if(command=="launch-config")ShowSettings();
                else if(command.StartsWith("console-source:")){
                    string sourceName=command.Substring(15);
                    if(sourceName=="lifecycle"||sourceName=="phone"||sourceName=="Memory"||sourceName=="Assembly"||sourceName=="Embeddings"){consoleSource=sourceName;actionOutput="";await RefreshMonitor();}
                }
                else if(command=="phone-start")await PhoneCommand("Start");
                else if(command=="phone-stop")await PhoneCommand("Stop");
                else if(command=="open-dsh")OpenDsh();
                else if(command=="start-dsh")ApplicationAction("startDsh");
                else if(command=="stop-dsh")ApplicationAction("stopDsh");
                else if(command=="restart-dsh")ApplicationAction("restartDsh");
                else if(command=="model-memories")ApplicationAction("memories");
                else if(command=="start-strata")ApplicationAction("startStrata");
                else if(command=="stop-strata")ApplicationAction("stopStrata");
                else if(command=="refresh-status")await CheckStatus();
                else if(command=="open-strata")System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("http://127.0.0.1:8080/"){UseShellExecute=true});
                else if(command=="open-cmps")await web.ExecuteScriptAsync("showPage('cmps');");
                else if(command=="open-ppis")await web.ExecuteScriptAsync("showSettings('ppis');");
                else {
                    if(command=="start-ppis")command="ppis:Start:All";
                    if(command=="stop-ppis")command="ppis:Stop:All";
                    if(command=="status-ppis")command="ppis:Status:All";
                    if(command=="restart-embeddings")command="ppis:Restart:Embeddings";
                    if(command.StartsWith("ppis:")){
                        var parts=command.Split(':');
                        if(parts.Length!=3 || Array.IndexOf(new[]{"Start","Stop","Restart","Status"},parts[1])<0)return;
                        int index=Array.IndexOf(new[]{"All","Memory","Assembly","Embeddings"},parts[2]);if(index<0)return;
                        await ppis.RunSelected(index,parts[1]);await ShowConsole(ppis.LastResult);
                    }
                }
            };
            web.CoreWebView2.SetVirtualHostNameToFolderMapping("polaris.local", ui, CoreWebView2HostResourceAccessKind.DenyCors);
            web.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!Allowed(e.Uri)) { e.Cancel = true; status.Text = "Open external destinations in your browser."; }
            };
            web.CoreWebView2.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled = true;
                Uri address;
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out address) || (address.Scheme!="http" && address.Scheme!="https"))return;
                try {System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(address.AbsoluteUri){UseShellExecute=true});}
                catch(Exception ex){status.Text="Could not open browser: "+ex.Message;}
            };
            web.CoreWebView2.NavigationCompleted += async delegate(object s, CoreWebView2NavigationCompletedEventArgs e) {
                bool preview = new Uri(web.Source.AbsoluteUri).Host == "polaris.local";
                status.Text = !e.IsSuccess ? "Page unavailable: " + e.WebErrorStatus : preview
                    ? "Live status. Closing Polaris leaves services running."
                    : "Live local application. Closing this window leaves services running.";
                Directory.CreateDirectory(data);
                File.WriteAllText(Path.Combine(data, "desktop-status.txt"), DateTimeOffset.Now.ToString("o") + " navigation=" + e.IsSuccess + " preview=" + preview);
                if (preview) await web.ExecuteScriptAsync("document.querySelectorAll('#page-overview .dbtns button').forEach(b=>{b.disabled=true;b.title='Not available yet';});document.querySelectorAll('.btn-start').forEach(b=>b.onclick=()=>polarisCommand('start-polaris'));");
                if (preview) {overviewRead=DateTime.MinValue;await web.ExecuteScriptAsync("window.polarisBindOverview && window.polarisBindOverview();");}
            };
            Navigate(target);
            try {await Task.Run(()=>LifecyclePanel.EnsureControl(Path.GetFullPath(Path.Combine(ui,"..",".."))));}catch{}
            monitorTimer.Start();
        } catch (Exception ex) {
            status.Text = "Desktop initialization failed.";
            MessageBox.Show(this, ex.Message, "Polaris desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
    [STAThread] static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        new PolarisApplication().Run(Environment.GetCommandLineArgs());
    }
}

sealed class PolarisApplication : Microsoft.VisualBasic.ApplicationServices.WindowsFormsApplicationBase
{
    public PolarisApplication(){IsSingleInstance=true;EnableVisualStyles=true;}
    protected override void OnCreateMainForm(){MainForm=new PolarisWindow();}
    protected override void OnStartupNextInstance(Microsoft.VisualBasic.ApplicationServices.StartupNextInstanceEventArgs args)
    {
        base.OnStartupNextInstance(args);
        ((PolarisWindow)MainForm).ShowFromTray();
        args.BringToForeground=true;
    }
}
