# Test-only window. Commands can affect only this process's synthetic forms.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Threading;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public class ScreenFixtureForm : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    public ScreenFixtureForm(string title, string label) {
        Text=title; StartPosition=FormStartPosition.Manual; Location=new Point(60,60); Size=new Size(480,280);
        BackColor=Color.White; ShowInTaskbar=false;
        Controls.Add(new Label { Text=label, AutoSize=false, Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter, Font=new Font("Arial",22), ForeColor=Color.DarkBlue });
    }
}
public class ScreenFixture {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
    public static void Run() {
        Application.EnableVisualStyles(); var host=new Control(); var unused=host.Handle;
        string title="DSH screen fixture "+Guid.NewGuid().ToString("N"); ScreenFixtureForm target=null,cover=null;
        var input=new Thread(()=> { string line; while((line=Console.ReadLine())!=null) { var command=line; host.BeginInvoke(new Action(()=> {
            try {
                if(command=="create") { target=new ScreenFixtureForm(title,"DSH SCREEN TEST 42"); target.Show(); }
                else if(command=="drawing") target.Text="Sketchbook - reference drawing";
                else if(command=="rename") target.Text="Banking - synthetic test";
                else if(command=="cover") { cover=new ScreenFixtureForm(title+" cover","COVER WINDOW"); cover.Show(); SetWindowPos(cover.Handle,IntPtr.Zero,0,0,0,0,0x0013); }
                else if(command=="minimize") ShowWindow(target.Handle,7);
                else if(command=="close") { target.Close(); target=null; }
                else if(command=="exit") { if(target!=null)target.Close(); if(cover!=null)cover.Close(); Application.ExitThread(); }
                else if(command!="status") throw new Exception();
                Console.WriteLine("{\"ok\":true,\"title\":\""+title+"\",\"foreground\":\""+GetForegroundWindow().ToInt64()+"\"}");
            } catch { Console.WriteLine("{\"ok\":false}"); }
        })); } host.BeginInvoke(new Action(()=>Application.ExitThread())); });
        input.IsBackground=true; input.Start(); Application.Run(); host.Dispose();
    }
}
'@
[ScreenFixture]::Run()
