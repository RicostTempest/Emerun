using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Desktop : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
    readonly WebView2 web = new WebView2();
    readonly string url, secret;
    readonly bool monitor;
    bool full, maximized;
    Rectangle previous;
    bool wasMaximized;

    [STAThread] static void Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        var data = new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(File.ReadAllText(args[0]));
        if(!Regex.IsMatch(data["url"], @"^http://127\.0\.0\.1:\d+$")) return;
        Application.Run(new Desktop(data["url"],data["admin"],""));
    }
    public Desktop(string origin,string key,string suffix) {
        url=origin; secret=key; monitor=suffix.Length>0;
        Text=monitor?"Emerun · 日志监控":"Emerun · 运行工作台";
        Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        var area=Screen.FromPoint(Cursor.Position).WorkingArea;
        float scale;
        using(var g=Graphics.FromHwnd(IntPtr.Zero)) scale=g.DpiX/96;
        Size=new Size(Math.Min((int)((monitor?1080:1400)*scale),area.Width),
                      Math.Min((int)((monitor?680:880)*scale),area.Height));
        MinimumSize=new Size(540,360);
        {
            FormBorderStyle=FormBorderStyle.None;
            BackColor=Color.FromArgb(232,235,230);
            Padding=new Padding(4);
        }
        Controls.Add(web);
        web.Dock=DockStyle.Fill;
        Shown+=async delegate {
            try {
                var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Application.StartupPath,"profile"));
                await web.EnsureCoreWebView2Async(env);
                var core=web.CoreWebView2;
                if(monitor)core.Settings.AreBrowserAcceleratorKeysEnabled=false;
                core.NavigationStarting+=(o,e)=>{ e.Cancel=!e.Uri.StartsWith(url+"/",StringComparison.Ordinal); };
                core.NewWindowRequested+=(o,e)=>{ e.Handled=true; };
                core.DocumentTitleChanged+=delegate { Text=core.DocumentTitle; };
                core.WebMessageReceived+=(o,e)=>{
                    if(!e.Source.StartsWith(url+"/",StringComparison.Ordinal))return;
                    var command=e.TryGetWebMessageAsString();
                    BeginInvoke(new Action(()=>HandleCommand(command)));
                };
                core.NavigationCompleted+=delegate {
                    SyncFrame();
                    if(monitor) SendTabs();
                    else foreach(var child in panels.Values)
                        core.PostWebMessageAsString("restore|"+child.snapshot);
                };
                core.Navigate(url+"/#"+secret+suffix);
            } catch(Exception ex) {MessageBox.Show(ex.Message,"Emerun");Close();}
        };
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x112) {
            int op=m.WParam.ToInt32()&0xfff0;
            if((op==0xf030 && !maximized && !full) ||
               (op==0xf120 && (maximized||full) && WindowState!=FormWindowState.Minimized)){
                HandleCommand("max");return;
            }
        }
        base.WndProc(ref m);
        if(m.Msg!=0x84||full||maximized||WindowState!=FormWindowState.Normal)return;
        Point p=PointToClient(Cursor.Position);
        int x=p.X<8?-1:p.X>=Width-8?1:0, y=p.Y<8?-1:p.Y>=Height-8?1:0;
        if(x!=0||y!=0)m.Result=(IntPtr)(y<0?13+x:y>0?16+x:x<0?10:11);
    }
    void SyncFrame() {
        Padding=new Padding(full||maximized?0:4);
        if(web.CoreWebView2!=null)
            web.CoreWebView2.PostWebMessageAsString(full?"full":maximized?"max":"normal");
    }
    // A borderless WinForms window can have MaximizedBounds scaled twice
    // on mixed-DPI desktops. Set the screen rectangle directly instead.
    void ApplyFrame(Screen display) {
        Bounds=full?display.Bounds:maximized?display.WorkingArea:previous;
        SyncFrame();
    }
    // The workbench owns tab membership. Keep the latest snapshot until
    // each WebView has navigated, and replay it after a workbench reload.
    readonly Dictionary<string,Desktop> panels=new Dictionary<string,Desktop>();
    Desktop parentPanel;
    string snapshot;
    void SendTabs() {
        if(snapshot!=null && web.CoreWebView2!=null)
            web.CoreWebView2.PostWebMessageAsString(snapshot);
    }
    void RouteLogs(string message) {
        if(!Regex.IsMatch(message,@"^logs\|[\w-]+\|(focus|update|close)\|[\w-]+\|[\w,-]*$"))return;
        var parts=message.Split('|');
        string key=parts[1];
        Desktop panel;
        if(!panels.TryGetValue(key,out panel)) {
            if(parts[2]!="focus")return;
            panel=new Desktop(url,secret,":run:"+parts[3]);
            panels[key]=panel;
            panel.parentPanel=this;
            panel.snapshot=message;
            panel.FormClosed+=delegate {
                panels.Remove(key);
                if(!IsDisposed && web.CoreWebView2!=null)
                    web.CoreWebView2.PostWebMessageAsString("closed|"+key);
            };
            panel.Show();
            return;
        }
        if(parts[2]=="close"){panel.Close();return;}
        panel.snapshot=message;
        panel.SendTabs();
        if(parts[2]=="focus"){
            if(panel.WindowState==FormWindowState.Minimized)panel.WindowState=FormWindowState.Normal;
            panel.Activate();
        }
    }
    void HandleCommand(string cmd) {
        if(cmd=="close"){Close();return;}
        if(cmd.StartsWith("logs|")) {
            if(monitor) {
                if(parentPanel!=null && !parentPanel.IsDisposed)
                    parentPanel.web.CoreWebView2.PostWebMessageAsString(cmd);
            } else RouteLogs(cmd);
            return;
        }
        if(cmd=="min"){WindowState=FormWindowState.Minimized;return;}
        if(cmd=="drag"&&!full&&WindowState==FormWindowState.Normal){
            if(maximized) {
                var cursor=Cursor.Position;
                double fraction=(cursor.X-Left)/(double)Width;
                var area=Screen.FromControl(this).WorkingArea;
                maximized=false;
                previous.Location=new Point(cursor.X-(int)(previous.Width*fraction),Math.Max(area.Top,Top));
                ApplyFrame(Screen.FromControl(this));
            }
            ReleaseCapture();SendMessage(Handle,0xA1,(IntPtr)2,IntPtr.Zero);return;
        }
        if(cmd=="fullscreen"||cmd=="max"){
            var display=Screen.FromControl(this);
            if(!full&&!maximized) previous=Bounds;
            if(cmd=="fullscreen"){
                if(full){ full=false;maximized=wasMaximized; }
                else { wasMaximized=maximized;full=true; }
            } else if(full) {
                full=false;maximized=false;
            } else maximized=!maximized;
            ApplyFrame(display);
        }
    }
}
