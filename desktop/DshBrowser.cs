using System;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class PolarisWindow
{
    readonly WebView2 dshBrowser = new WebView2();
    bool dshOpening, dshVisible, dshLoaded;
    readonly JavaScriptSerializer dshJson = new JavaScriptSerializer();

    void DshBounds(string json)
    {
        try {
            var b=dshJson.Deserialize<Dictionary<string,object>>(json);
            dshVisible=Convert.ToBoolean(b["visible"]);
            double scale=web.Width/Math.Max(1.0,Convert.ToDouble(b["viewport"]));
            var rect=new Rectangle((int)(Convert.ToDouble(b["x"])*scale),(int)(Convert.ToDouble(b["y"])*scale),(int)(Convert.ToDouble(b["width"])*scale),(int)(Convert.ToDouble(b["height"])*scale));
            rect=Rectangle.Intersect(web.ClientRectangle,rect);
            dshBrowser.Bounds=rect;
            dshBrowser.Visible=dshVisible && dshLoaded && rect.Width>0 && rect.Height>0;
            if(dshBrowser.Visible)dshBrowser.BringToFront();
            if(dshVisible && !dshLoaded && !dshOpening)OpenEmbeddedDsh(false);
        }catch {dshBrowser.Visible=false;}
    }
    async Task DshMessage(string message)
    {
        if(!IsDisposed && web.CoreWebView2!=null)await web.ExecuteScriptAsync("window.polarisDshStatus && window.polarisDshStatus("+dshJson.Serialize(message)+");");
    }
    static string DshProof(string key,string value)
    {
        using(var h=new HMACSHA256(Encoding.UTF8.GetBytes(key)))return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
    }
    Dictionary<string,object> DshRequest(string path,string body=null)
    {
        var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091"+path);
        request.Proxy=null;request.Timeout=6000;request.AllowAutoRedirect=false;
        if(body!=null){request.Method="POST";request.ContentType="application/json";var bytes=Encoding.UTF8.GetBytes(body);request.ContentLength=bytes.Length;using(var stream=request.GetRequestStream())stream.Write(bytes,0,bytes.Length);}
        using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return dshJson.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
    }
    string EmbeddedDshLink()
    {
        string root=Path.GetFullPath(Path.Combine(ui,"..",".."));
        var key=Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Path.Combine(root,".private","dsh-pairing.key")),Encoding.UTF8.GetBytes("DSH Pet pairing v1"),DataProtectionScope.CurrentUser));
        var bytes=new byte[32];using(var random=RandomNumberGenerator.Create())random.GetBytes(bytes);
        var nonce=BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();
        var challenge=DshRequest("/challenge?nonce="+nonce);
        var ready=(bool)challenge["ready"];
        if((string)challenge["proof"]!=DshProof(key,"pet:"+nonce+":"+(ready?"true":"false")))throw new Exception("Control identity did not match.");
        var result=DshRequest("/desktop-link",dshJson.Serialize(new {nonce=nonce,proof=DshProof(key,"desktop:"+nonce)}));
        var link=(string)result["link"];
        if((string)result["proof"]!=DshProof(key,"desktop:"+nonce+":"+link))throw new Exception("Control identity did not match.");
        Uri address;
        if(!Uri.TryCreate(link,UriKind.Absolute,out address)||!IsDshAddress(address)||address.AbsolutePath!="/"||!String.IsNullOrEmpty(address.UserInfo)||!String.IsNullOrEmpty(address.Fragment))throw new Exception("Invalid DSH address.");
        return link;
    }
    static bool IsDshAddress(Uri address){return address.Scheme=="http" && address.Host=="127.0.0.1" && address.Port==3080;}
    async void OpenEmbeddedDsh(bool startIfOffline)
    {
        if(dshOpening)return;
        dshOpening=true;bool failed=false;
        try {
            await DshMessage("Connecting to DSH…");
            if(startIfOffline){
                var state=await Task.Run(()=>DshRequest("/api/status"));
                var launcher=(Dictionary<string,object>)state["launcher"];
                if(!(bool)launcher["dsh"]){ApplicationAction("startDsh");await DshMessage("Start requested. Waiting for DSH…");}
            }
            if(dshBrowser.CoreWebView2==null){
                dshBrowser.Visible=false;Controls.Add(dshBrowser);
                var env=web.CoreWebView2.Environment;
                var options=env.CreateCoreWebView2ControllerOptions();options.ProfileName="DSH";options.IsInPrivateModeEnabled=true;
                await dshBrowser.EnsureCoreWebView2Async(env,options);
                dshBrowser.CoreWebView2.Settings.AreHostObjectsAllowed=false;
                dshBrowser.CoreWebView2.Settings.IsWebMessageEnabled=false;
                dshBrowser.CoreWebView2.NavigationStarting+=delegate(object s,CoreWebView2NavigationStartingEventArgs e){
                    Uri destination;if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out destination)||!IsDshAddress(destination)){e.Cancel=true;OpenDshExternal(e.Uri);}
                };
                dshBrowser.CoreWebView2.NewWindowRequested+=delegate(object s,CoreWebView2NewWindowRequestedEventArgs e){e.Handled=true;OpenDshExternal(e.Uri);};
                dshBrowser.CoreWebView2.NavigationCompleted+=async delegate(object s,CoreWebView2NavigationCompletedEventArgs e){
                    await DshMessage(e.IsSuccess && e.HttpStatusCode<400?"":"DSH unavailable. Use Start / Refresh to reconnect.");
                };
            }
            string link=null;
            for(int attempt=0;attempt<(startIfOffline?30:3);attempt++){
                try{link=await Task.Run(()=>EmbeddedDshLink());break;}
                catch{if(attempt==(startIfOffline?29:2))throw;}
                await Task.Delay(1000);
            }
            if(IsDisposed)return;
            dshBrowser.CoreWebView2.Navigate(link);
            dshLoaded=true;dshBrowser.Visible=dshVisible;dshBrowser.BringToFront();
        }catch {failed=true;}
        finally{dshOpening=false;}
        if(failed)await DshMessage("DSH is offline or still connecting. Use Start / Refresh to retry.");
    }
    void OpenDshExternal(string value)
    {
        Uri address;if(!Uri.TryCreate(value,UriKind.Absolute,out address)||(address.Scheme!="https"&&address.Scheme!="http"))return;
        try{System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(address.AbsoluteUri){UseShellExecute=true});}catch{}
    }
}
