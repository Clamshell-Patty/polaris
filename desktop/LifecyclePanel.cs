using System;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Diagnostics;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

sealed class LifecyclePanel : UserControl
{
    readonly TextBox output=new TextBox();
    readonly Button start=new Button {Text="Start Polaris",Width=145,Height=36};
    readonly Button cancel=new Button {Text="Cancel startup",Width=125,Height=36};
    readonly Button stop=new Button {Text="Stop Polaris",Width=120,Height=36};
    readonly Button stopAll=new Button {Text="Stop All",Width=110,Height=36};
    readonly Button check=new Button {Text="Check prerequisites",Width=155,Height=36};
    readonly Timer timer=new Timer();
    readonly string root;
    bool polling;
    internal LifecyclePanel(string projectRoot)
    {
        root=projectRoot;Dock=DockStyle.Fill;BackColor=Color.Black;
        var toolbar=new FlowLayoutPanel {Dock=DockStyle.Top,Height=48};
        foreach(var button in new[]{start,stop,stopAll,check,cancel}){button.ForeColor=Color.White;button.BackColor=Color.FromArgb(40,40,40);button.UseVisualStyleBackColor=false;}
        toolbar.Controls.Add(start);toolbar.Controls.Add(stop);toolbar.Controls.Add(stopAll);toolbar.Controls.Add(check);toolbar.Controls.Add(cancel);
        stop.Visible=true;cancel.Enabled=false;
        start.Click+=async delegate {await Command("Start");};
        cancel.Click+=async delegate {await Command("Cancel");};
        check.Click+=async delegate {await Command("Check");};
        stop.Click+=async delegate {
            if(MessageBox.Show(this,StopMessage("StopPolaris"),"Stop Polaris",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)==DialogResult.Yes)await Command("StopPolaris");
        };
        stopAll.Click+=async delegate {if(MessageBox.Show(this,StopMessage("StopAll"),"Stop All",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)==DialogResult.Yes)await Command("StopAll");};
        output.Dock=DockStyle.Fill;output.Multiline=true;output.ReadOnly=true;output.ScrollBars=ScrollBars.Vertical;
        output.BackColor=Color.FromArgb(8,8,8);output.ForeColor=Color.Gainsboro;output.Font=new Font("Consolas",11);
        output.Text="Core startup controls. Optional apps remain in existing controls.\r\nStart checks existing services and starts only missing components.";
        Controls.Add(output);Controls.Add(toolbar);
        timer.Interval=1500;timer.Tick+=async delegate {if(Visible)await RefreshStatus();};timer.Start();
    }
    internal static string StopMessage(string action)
    {
        return "Stop the desktop pet, PPIS Memory, Assembly, Inspector, embeddings, speech and the Polaris database/search containers? Active requests may be interrupted. "+(action=="StopPolaris"?"DSH and Strata stay running. ":"DSH and Strata also stop. ")+"Docker, Tailscale, LM Studio, QQ, phone gateways and other apps stay running. Desktop controls remain available.";
    }
    internal static string Request(string action)
    {
        var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091/api/lifecycle");
        request.Proxy=null;request.Timeout=4000;
        if(action!=null){
            request.Method="POST";request.ContentType="application/json";request.Headers["Origin"]="http://127.0.0.1:3091";
            var bytes=Encoding.UTF8.GetBytes("{\"action\":\""+action+"\",\"confirmInterrupt\":true}");
            request.ContentLength=bytes.Length;using(var stream=request.GetRequestStream())stream.Write(bytes,0,bytes.Length);
        }
        try{using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();}
        catch(WebException ex){if(ex.Response!=null)using(var reader=new StreamReader(ex.Response.GetResponseStream()))throw new Exception(reader.ReadToEnd());throw;}
    }
    internal static async Task<string> ControllerRequest(string root,string action,bool confirmInterrupt=false)
    {
        string script="try{const{pathToFileURL}=await import('node:url');const path=await import('node:path');const root=process.argv[1],action=process.argv[2];const{controllerRoots}=await import(pathToFileURL(path.join(root,'lifecycle/entries.mjs')).href);const host=controllerRoots(root).hostRoot;if(action==='ensureControl'){const{lifecycle}=await import(pathToFileURL(path.join(root,'control/lifecycle.mjs')).href);await lifecycle(root,host,()=>{throw Error('Bootstrap cannot execute a workload');}).ensureController();}const{requestApplication,waitApplication}=await import(pathToFileURL(path.join(root,'control/dsh.mjs')).href);const ticket=await requestApplication(host,{action,confirmInterrupt:process.argv[3]==='true'},root);await waitApplication(host,ticket,root,{timeout:90000});console.log(JSON.stringify({requestId:ticket.requestId,status:'completed'}));}catch(error){console.error(error.message);process.exitCode=1;}";
        var info=new ProcessStartInfo("node.exe","--input-type=module -e "+PhoneConnection.Quote(script)+" "+PhoneConnection.Quote(root)+" "+PhoneConnection.Quote(action)+" "+(confirmInterrupt?"true":"false")) {
            WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        using(var process=Process.Start(info)) {
            Task<string> stdout=process.StandardOutput.ReadToEndAsync(),stderr=process.StandardError.ReadToEndAsync();
            await Task.Run(()=>process.WaitForExit());
            string output=await stdout,error=await stderr;
            if(process.ExitCode!=0)throw new InvalidOperationException("Controller request failed: "+error.Trim());
            return output.Trim();
        }
    }
    internal static void EnsureControl(string root)
    {
        bool occupied=false;
        using(var client=new TcpClient()){try{client.Connect("127.0.0.1",3091);occupied=true;}catch(SocketException){}}
        if(!occupied){
            ControllerRequest(root,"ensureControl").GetAwaiter().GetResult();
        }
        for(int i=0;i<20;i++){
            try{var value=new JavaScriptSerializer().DeserializeObject(Request(null)) as System.Collections.Generic.Dictionary<string,object>;
                if(value!=null&&value.ContainsKey("service")&&(string)value["service"]=="Polaris lifecycle")return;
                throw new Exception("Port 3091 is not the expected Polaris Control.");
            }catch{if(occupied||i==19)throw;System.Threading.Thread.Sleep(500);}
        }
    }
    internal Task StartPolaris(){return Command("Start");}
    async Task Command(string action)
    {
        start.Enabled=stop.Enabled=stopAll.Enabled=check.Enabled=false;
        try{await Task.Run(()=>{EnsureControl(root);Request(action);});await RefreshStatus();}
        catch(Exception ex){output.Text=ex.Message;start.Enabled=stop.Enabled=stopAll.Enabled=check.Enabled=true;}
    }
    async Task RefreshStatus()
    {
        if(polling)return;polling=true;
        try{
            string text=await Task.Run(()=>Request(null));
            var data=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(text);
            bool busy=(bool)data["busy"];
            start.Enabled=stop.Enabled=stopAll.Enabled=check.Enabled=!busy;cancel.Enabled=busy;stop.Visible=true;
            output.Text=(string)data["stage"]+"\r\n\r\n"+(data["error"]??"")+"\r\n\r\n"+new JavaScriptSerializer().Serialize(data["details"]);
        }catch(Exception ex){output.Text="Polaris Control unavailable: "+ex.Message+"\r\nPress Start Polaris or Check prerequisites to start Control if it is off.";}
        finally{polling=false;}
    }
    protected override void Dispose(bool disposing){if(disposing)timer.Dispose();base.Dispose(disposing);}
}
