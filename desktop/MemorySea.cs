using System;
using System.IO;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

partial class PolarisWindow
{
    bool memorySeaBusy;
    async Task LoadMemorySea(bool refresh)
    {
        if(memorySeaBusy)return;
        memorySeaBusy=true;
        string snapshot=null,error=null;
        try {
            await web.ExecuteScriptAsync("window.polarisMemorySeaBusy && window.polarisMemorySeaBusy(true);");
            snapshot=await Task.Run(()=>{
                var root=Path.GetFullPath(Path.Combine(ui,"..",".."));
                var output=Path.Combine(root,".private","memory-sea");
                var file=Path.Combine(output,"snapshot.js");
                if(refresh || !File.Exists(file)){
                    var start=new ProcessStartInfo("python.exe"){
                        Arguments="-B \""+Path.Combine(root,"ppis","memory-sea","build_snapshot.py")+"\" --output \""+output+"\"",
                        WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,
                        RedirectStandardOutput=true,RedirectStandardError=true
                    };
                    using(var process=Process.Start(start)){
                        // Do not forward private Python exception output to the page or console.
                        var stdout=process.StandardOutput.ReadToEndAsync();
                        var stderr=process.StandardError.ReadToEndAsync();
                        if(!process.WaitForExit(120000)){
                            process.Kill();
                            throw new Exception("Memory refresh timed out. The previous capture is retained.");
                        }
                        if(process.ExitCode!=0)throw new Exception("Memory refresh unavailable. Check MongoDB and the installed Python environments; the previous capture is retained.");
                    }
                }
                return File.ReadAllText(file);
            });
        }catch(Exception ex){
            error=ex is System.ComponentModel.Win32Exception || ex is IOException
                ? "Visualization could not read its private capture or start the installed snapshot builder." : ex.Message;
        }finally{memorySeaBusy=false;}
        if(IsDisposed || web.CoreWebView2==null || web.Source.Host!="polaris.local")return;
        var json=new JavaScriptSerializer();json.MaxJsonLength=int.MaxValue;
        await web.ExecuteScriptAsync("window.polarisMemorySeaResult && window.polarisMemorySeaResult("+json.Serialize(snapshot)+","+json.Serialize(error)+");");
    }
}
