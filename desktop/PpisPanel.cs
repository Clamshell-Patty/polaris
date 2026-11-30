using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed class PpisPanel : UserControl
{
    readonly TextBox output = new TextBox();
    readonly ComboBox source = new ComboBox();
    readonly ComboBox component = new ComboBox();
    readonly Label state = new Label();
    readonly CheckBox follow = new CheckBox();
    readonly Timer timer = new Timer();
    readonly FlowLayoutPanel toolbar = new FlowLayoutPanel();
    readonly string root;
    bool busy;
    public PpisPanel(string projectRoot)
    {
        root=projectRoot; Dock=DockStyle.Fill; BackColor=Color.Black; ForeColor=Color.White;
        toolbar.Dock=DockStyle.Top; toolbar.Height=76; toolbar.AutoScroll=true;
        component.DropDownStyle=ComboBoxStyle.DropDownList; component.Width=180;
        component.Items.AddRange(new object[]{"Memory + Assembly","Memory","Assembly","Embeddings"});component.SelectedIndex=0;
        component.SelectedIndexChanged+=delegate { if(component.SelectedIndex>0)source.SelectedIndex=component.SelectedIndex-1; };
        toolbar.Controls.Add(component);
        foreach(string action in new [] {"Start", "Stop", "Restart", "Status"}) {
            var button=new Button {Text=action == "Status" ? "Check status" : action+" selected", Width=110, Height=30, BackColor=Color.FromArgb(32,32,32)};
            string captured=action;
            button.Click += async delegate { await Command(captured); };
            toolbar.Controls.Add(button);
        }
        source.DropDownStyle=ComboBoxStyle.DropDownList; source.Width=140;
        source.Items.AddRange(new object[]{"Memory", "Assembly", "Embeddings"}); source.SelectedIndex=0;
        source.SelectedIndexChanged += delegate { RefreshLog(); };
        follow.Text="Follow logs"; follow.Checked=true; follow.Width=110;
        var refresh=new Button {Text="Refresh logs", Width=100}; refresh.Click += delegate { RefreshLog(); };
        toolbar.Controls.Add(source); toolbar.Controls.Add(follow); toolbar.Controls.Add(refresh);
        state.Text="Select a component to control. Memory + Assembly excludes shared embeddings. Status shows listeners; logs show output.";
        state.Dock=DockStyle.Top; state.Height=44;
        output.Multiline=true; output.ReadOnly=true; output.WordWrap=false; output.ScrollBars=ScrollBars.Both;
        output.Dock=DockStyle.Fill; output.BackColor=Color.FromArgb(8,8,8); output.ForeColor=Color.Gainsboro;
        output.Font=new Font("Consolas",10);
        Controls.Add(output); Controls.Add(state); Controls.Add(toolbar);
        timer.Interval=1500; timer.Tick += delegate { if(Visible && follow.Checked) RefreshLog(); }; timer.Start();
        VisibleChanged += delegate { if(Visible) RefreshLog(); };
    }
    static internal string Tail(string file)
    {
        using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite | FileShare.Delete)) {
            bool clipped=stream.Length>65536;
            stream.Seek(Math.Max(0,stream.Length-65536),SeekOrigin.Begin);
            using(var reader=new StreamReader(stream,Encoding.UTF8,true)) {
                if(clipped) reader.ReadLine();
                return reader.ReadToEnd();
            }
        }
    }
    internal string LastResult { get { return state.Text; } }
    internal static string ReadLog(string root,int index)
    {
            string text;
            if(index==2) {
                string file=Path.Combine(root,".private","ppis","embeddings","embedding.log");
                text=File.Exists(file) ? "Existing embedding log; file time: "+File.GetLastWriteTime(file)+"\r\nThis log does not establish current service readiness.\r\n\r\n"+Tail(file) : "No embedding log exists yet.";
            } else {
                string name=index==0 ? "memory" : "assembly";
                string logs=Path.Combine(root,".private","ppis","logs");
                string latest=Directory.Exists(logs) ? Directory.GetFiles(logs,name+".*.stdout.log").OrderByDescending(x=>x,StringComparer.Ordinal).FirstOrDefault() : null;
                if(latest==null) text="No captured "+name+" output. An existing console-started worker is left running. Capture begins on its next managed start; no automatic restart is performed.";
                else {
                    string error=latest.Replace(".stdout.log",".stderr.log");
                    text=Path.GetFileName(latest)+"\r\nFile time: "+File.GetLastWriteTime(latest)+" — retained output, not a readiness check.\r\n\r\nSTDOUT\r\n"+Tail(latest)+"\r\nSTDERR\r\n"+(File.Exists(error)?Tail(error):"");
                }
            }
            return text;
    }
    void RefreshLog()
    {
        try {
            string text=ReadLog(root,source.SelectedIndex);
            if(output.Text!=text) {output.Text=text; if(follow.Checked){output.SelectionStart=output.TextLength;output.ScrollToCaret();}}
        } catch(IOException ex) { state.Text="Log temporarily unavailable: "+ex.Message; }
          catch(UnauthorizedAccessException ex) { state.Text="Log access unavailable: "+ex.Message; }
    }
    internal Task RunSelected(int index,string action){if(busy)return Task.FromResult(0);component.SelectedIndex=index;return Command(action);}
    async Task Command(string action)
    {
        if(busy) return;
        string selected=new [] {"All","Memory","Assembly","Embeddings"}[component.SelectedIndex];
        if((action=="Stop" || action=="Restart") && MessageBox.Show(this,"This interrupts "+component.Text+" and may fail active requests. Other components remain running. Continue?",action+" PPIS",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes) return;
        busy=true; toolbar.Enabled=false; state.Text=action+" requested...";
        try {
            string result=await Task.Run(()=> {
                LifecyclePanel.EnsureControl(root);
                var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3091/api/ppis?component="+selected);
                request.Proxy=null; request.Timeout=30000;
                if(action!="Status") {
                    request.Method="POST"; request.ContentType="application/json"; request.Headers["Origin"]="http://127.0.0.1:3091";
                    byte[] bytes=Encoding.UTF8.GetBytes("{\"action\":\""+action+"\",\"component\":\""+selected+"\"}"); request.ContentLength=bytes.Length;
                    using(var body=request.GetRequestStream())body.Write(bytes,0,bytes.Length);
                }
                try {using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream())) return reader.ReadToEnd();}
                catch(WebException ex){if(ex.Response!=null)using(var reader=new StreamReader(ex.Response.GetResponseStream()))throw new Exception(reader.ReadToEnd());throw;}
            });
            state.Text=result;
        } catch(Exception ex) {state.Text="Control request failed: "+ex.Message;}
        finally {busy=false;toolbar.Enabled=true;RefreshLog();}
    }
    protected override void Dispose(bool disposing) {if(disposing)timer.Dispose();base.Dispose(disposing);}
}
