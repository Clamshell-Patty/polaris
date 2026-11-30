using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

static class PhoneConnection
{
    static readonly Lazy<string> configuredRoot = new Lazy<string>(() => ResolveRoot(Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..",".."))));
    internal static string Root { get { return configuredRoot.Value; } }
    internal static string Quote(string value)
    {
        if(value.IndexOf('"')>=0 || value.IndexOf('\r')>=0 || value.IndexOf('\n')>=0)throw new ArgumentException("Invalid phone configuration argument");
        return "\""+value+"\"";
    }
    internal static string ResolveRoot(string projectRoot)
    {
        string script="try{const{pathToFileURL}=await import('node:url');const{services}=await import(pathToFileURL(process.argv[1]).href);const root=services(process.argv[2]).get('phone-dsh').start.cwd;if(typeof root!=='string')throw Error();console.log(JSON.stringify(root));}catch{process.exitCode=1;}";
        var info=new ProcessStartInfo("node.exe","--input-type=module -e "+Quote(script)+" "+Quote(Path.Combine(projectRoot,"control","services.mjs"))+" "+Quote(projectRoot)) {
            WorkingDirectory=projectRoot,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Normal,RedirectStandardOutput=true,RedirectStandardError=true
        };
        using(var process=Process.Start(info)) {
            string output=process.StandardOutput.ReadToEnd();process.StandardError.ReadToEnd();process.WaitForExit();
            if(process.ExitCode!=0)throw new InvalidOperationException("Phone configuration unavailable; configure the registry and relaunch Polaris.");
            string result=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<string>(output);
            if(String.IsNullOrWhiteSpace(result)||!Path.IsPathRooted(result)||!Directory.Exists(result))throw new InvalidOperationException("Configured phone project is unavailable.");
            return result;
        }
    }
    internal static Task<string> Run(string action,bool confirmInterrupt=false)
    {
        string projectRoot=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..",".."));
        return Run(projectRoot,action,confirmInterrupt);
    }
    internal static async Task<string> Run(string projectRoot,string action,bool confirmInterrupt)
    {
        if(action!="Start" && action!="Stop")throw new ArgumentException("Unknown phone action");
        if(action=="Stop" && !confirmInterrupt)throw new InvalidOperationException("Confirm phone interruption first.");
        string receipt=await LifecyclePanel.ControllerRequest(projectRoot,action=="Start"?"startPhone":"stopPhone",confirmInterrupt);
        return DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss zzz")+" "+action+" phone connection completed.\r\n"+receipt;
    }
    internal static string ReadLog()
    {
        var output=new StringBuilder("PHONE CONNECTION\r\nRetained helper output; timestamps do not establish live readiness.\r\n");
        string phoneRoot;try{phoneRoot=Root;}catch{return output.Append("Phone configuration unavailable; configure the registry and relaunch Polaris.").ToString();}
        foreach(string name in new[]{"phone-connection.log","polaris-caddy.stdout.log","polaris-caddy.stderr.log","caddy.stdout.log","caddy.stderr.log","strata-caddy.stdout.log","strata-caddy.stderr.log","phone-autologin.stdout.log","phone-autologin.stderr.log"}) {
            string file=Path.Combine(phoneRoot,"temp",name);
            output.Append("\r\n--- "+name+" ---\r\n");
            try {output.Append(File.Exists(file)?File.GetLastWriteTime(file)+"\r\n"+PpisPanel.Tail(file):"No captured output yet.");}
            catch(IOException ex){output.Append("Log temporarily unavailable: "+ex.Message);}
        }
        return output.ToString();
    }
}

partial class PolarisWindow
{
    bool phoneBusy;
    async Task PhoneCommand(string action)
    {
        if(phoneBusy)return;
        if(action=="Stop" && System.Windows.Forms.MessageBox.Show(this,"Disconnect all phone links (Polaris, DSH and Strata)? Local AI services stay running.","Stop phone connection",System.Windows.Forms.MessageBoxButtons.YesNo,System.Windows.Forms.MessageBoxIcon.Warning)!=System.Windows.Forms.DialogResult.Yes)return;
        phoneBusy=true;consoleSource="phone";
        await web.ExecuteScriptAsync("document.getElementById('consoleSource').value='phone';window.polarisConsoleSource();document.querySelectorAll('#phoneConsoleActions button').forEach(b=>b.disabled=true);");
        await ShowConsole(action+" phone connection requested...");
        try{await PhoneConnection.Run(action,action=="Stop");actionOutput="";} // The shared log reports completion from either phone control surface.
        catch(Exception ex){actionOutput="Phone connection: "+ex.Message;}
        finally{phoneBusy=false;}
        await web.ExecuteScriptAsync("document.querySelectorAll('#phoneConsoleActions button').forEach(b=>b.disabled=false);");
        await RefreshMonitor();
    }
}
