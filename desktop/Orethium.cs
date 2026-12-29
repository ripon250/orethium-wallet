// Windows x64, .NET Framework 4.8 + WebView2. Native handoff runs separately from WebView2.
using System;
using System.IO;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyVersion("0.11.0.23")]
[assembly: System.Reflection.AssemblyFileVersion("0.11.0.23")]
[assembly: System.Reflection.AssemblyProduct("Orethium Local Devnet")]

internal sealed class OrethiumApp : Form {
#if MINER
    const string Page = "/mining", Product = "Miner";
#else
    const string Page = "/wallet", Product = "Wallet";
#endif
    const string Origin = "http://127.0.0.1:19748";
#if WALLET
    TransferDialog transfer;
#endif
    readonly WebView2 view = new WebView2();
    readonly bool check;
    readonly Timer limit = new Timer { Interval=25000 };
    readonly string folder;
    // Drop in-memory keys and stop any foreground worker before this
    // interactive session is reused. Never save a password or an unsigned form.
    void SessionChange(object sender, SessionSwitchEventArgs e) {
        if(e.Reason==SessionSwitchReason.SessionLock ||
           e.Reason==SessionSwitchReason.ConsoleDisconnect ||
           e.Reason==SessionSwitchReason.RemoteDisconnect) ResetView();
    }
    void PowerChange(object sender, PowerModeChangedEventArgs e) {
        if(e.Mode==PowerModes.Suspend) ResetView();
    }
    void ResetView() {
        if(!IsHandleCreated || IsDisposed || Disposing) return;
        try {
            BeginInvoke(new Action(delegate {
                if(IsDisposed || Disposing || view.IsDisposed) return;
#if WALLET
                if(transfer!=null)transfer.Close();
#endif
                if(view.CoreWebView2!=null) view.CoreWebView2.Navigate(Origin+Page);
            }));
        } catch(InvalidOperationException) { /* Window closed during notification. */ }
    }
    static bool Local(string raw) {
        Uri value;
        return Uri.TryCreate(raw,UriKind.Absolute,out value) && value.UserInfo.Length==0 &&
            value.GetLeftPart(UriPartial.Authority)==Origin;
    }
    static bool Attachment(string raw) {
        return raw==Origin+"/api/miner-download" ||
            (raw.StartsWith(Origin+"/api/downloads/",StringComparison.Ordinal) &&
             Regex.IsMatch(raw.Substring((Origin+"/api/downloads/").Length),@"\A[a-z]{1,24}\z"));
    }
    static bool PublicDocument(string raw) {
        return raw==Origin+"/api/network" || raw==Origin+"/api/openapi.json" || raw==Origin+"/api/snapshot" ||
            (raw.StartsWith(Origin+"/api/",StringComparison.Ordinal) &&
             Regex.IsMatch(raw.Substring((Origin+"/api/").Length),@"\A(?:block/(?:0|[1-9][0-9]{0,14})|transaction/[A-Fa-f0-9]{64})\z"));
    }
    OrethiumApp(bool testing) {
        check=testing;
        Text="Orethium "+Product+"   |   Local devnet 0.11.0";
        Size=new Size(1220,890); MinimumSize=new Size(470,550);
        StartPosition=FormStartPosition.CenterScreen;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=Color.FromArgb(8,14,31);
        view.Dock=DockStyle.Fill;
        Controls.Add(view);
#if WALLET
        var native=new Button { Dock=DockStyle.Top, Height=38, Font=new Font("Consolas",10),
            ForeColor=Color.FromArgb(91,238,211), BackColor=Color.FromArgb(19,29,53),
            FlatStyle=FlatStyle.Flat, Text="RUST   /   OFFLINE SIGNING    >    SIGN A HANDOFF REQUEST",
            TextAlign=ContentAlignment.MiddleCenter, Cursor=Cursors.Hand };
        native.FlatAppearance.BorderSize=0;
        native.Click+=(s,e)=>{
            if(check || transfer!=null)return;
            using(var dialog=new TransferDialog()) {
                transfer=dialog;
                try {dialog.ShowDialog(this);} finally {transfer=null;}
            }
        };
        Controls.Add(native);
#endif
        if(!check) {
            SystemEvents.SessionSwitch+=SessionChange;
            SystemEvents.PowerModeChanged+=PowerChange;
            FormClosed+=(s,e)=>{
                SystemEvents.SessionSwitch-=SessionChange;
                SystemEvents.PowerModeChanged-=PowerChange;
            };
        }
        folder=check ? Path.Combine(Path.GetTempPath(),"oth-desktop-"+Guid.NewGuid().ToString("N")) :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Orethium","Devnet",Product);
        Shown+=async (sender,args)=>{
            try {
                if(check){
#if WALLET
                    TransferDialog.CheckLibrary();
#endif
                    Opacity=0;ShowInTaskbar=false;
                    limit.Tick+=(s,e)=>{Environment.ExitCode=3;Close();};
                    limit.Start();
                }
                var env=await CoreWebView2Environment.CreateAsync(null,folder);
                await view.EnsureCoreWebView2Async(env);
                var web=view.CoreWebView2;
                web.Settings.AreHostObjectsAllowed=false;
                web.Settings.IsWebMessageEnabled=false;
                web.Settings.AreDevToolsEnabled=false;
                web.Settings.IsPasswordAutosaveEnabled=false;
                web.Settings.IsGeneralAutofillEnabled=false;
                web.Settings.AreDefaultContextMenusEnabled=false;
                web.Settings.AreBrowserAcceleratorKeysEnabled=false;
                web.NavigationStarting+=(s,e)=>{
                    e.Cancel=!Local(e.Uri) || new Uri(e.Uri).AbsolutePath.StartsWith("/api/",StringComparison.Ordinal);
                    // Approved public JSON links can open outside the packaged app only on a
                    // direct user click. Never send a redirected or arbitrary URL to the shell.
                    if(!check && e.IsUserInitiated && !e.IsRedirected && PublicDocument(e.Uri)) {
                        try { System.Diagnostics.Process.Start(e.Uri); }
                        catch(System.ComponentModel.Win32Exception) {
                            MessageBox.Show("Open this link in your browser.\n"+e.Uri,Text);
                        }
                    }
                };
                web.NewWindowRequested+=(s,e)=>{e.Handled=true;};
                web.PermissionRequested+=(s,e)=>{e.State=CoreWebView2PermissionState.Deny;};
                bool testingDownload=false;
                web.DownloadStarting+=(s,e)=>{
                    var u=e.DownloadOperation.Uri;
                    bool file=Attachment(u) && e.DownloadOperation.MimeType=="application/octet-stream";
                    e.Cancel=check || (!file && !u.StartsWith("blob:"+Origin+"/",StringComparison.Ordinal));
                    if(check && testingDownload) {
                        testingDownload=false;
                        limit.Stop();
                        Environment.ExitCode=file && u==Origin+"/api/miner-download" ? 0 : 4;
                        BeginInvoke(new Action(Close));
                    }
                };
                // Deliver application code from this reviewed bundle. Only data and events come from the local node.
                web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
                web.WebResourceRequested+=(s,e)=>{
                    string raw=e.Request.Uri;
                    if(raw=="ws://127.0.0.1:19748/api/events" && e.ResourceContext==CoreWebView2WebResourceContext.Websocket)return;
                    if(raw.StartsWith("blob:"+Origin+"/",StringComparison.Ordinal)||raw.StartsWith("data:image/",StringComparison.Ordinal))return;
                    if(Local(raw)) {
                        string path=new Uri(raw).AbsolutePath;
                        if(path.StartsWith("/api/",StringComparison.Ordinal) && (e.ResourceContext==CoreWebView2WebResourceContext.Fetch ||
                            e.ResourceContext==CoreWebView2WebResourceContext.XmlHttpRequest || e.ResourceContext==CoreWebView2WebResourceContext.Other))return;
                        if(e.ResourceContext==CoreWebView2WebResourceContext.Document) {
                            // WebView2 classifies <a download> as Document. Passing an attachment
                            // through the SPA fallback would save index.html under the build's name.
                            // Top-level navigation to any API URL remains canceled above.
                            if(e.Request.Method=="GET" && Attachment(raw))return;
                            if(!path.StartsWith("/api/",StringComparison.Ordinal))path="/index.html";
                        }
                        if(Regex.IsMatch(path,@"^/(?:assets/|fonts/)?[a-zA-Z0-9_-]+\.(?:css|js|png|svg|woff2|html)$")) {
                            byte[] content;
                            if(Package.Files.TryGetValue(path,out content)) {
                                var type=Path.GetExtension(path);
                                string mime=type==".js"?"text/javascript":type==".css"?"text/css":type==".png"?"image/png":
                                    type==".svg"?"image/svg+xml":type==".woff2"?"font/woff2":"text/html";
                                const string csp="default-src 'self'; connect-src 'self' ws://127.0.0.1:19748; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'";
                                e.Response=env.CreateWebResourceResponse(new MemoryStream(content,false),200,"OK",
                                    "Content-Type: "+mime+"\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: "+csp);
                                return;
                            }
                        }
                    }
                    e.Response=env.CreateWebResourceResponse(null,403,"Blocked","Content-Type: text/plain");
                };
                if(check) {
                    var poll=new Timer{Interval=400};
                    poll.Tick+=async (s,e)=>{
                        if(view.IsDisposed)return;
                        var result=await web.ExecuteScriptAsync("!!(document.querySelector('main h1') && document.querySelector('.brand img') && location.pathname==='"+Page+"' && document.querySelector('main').scrollWidth<=innerWidth)");
                        if(result=="true" && !testingDownload) {
                            poll.Stop();
                            testingDownload=true;
                            await web.ExecuteScriptAsync("(()=>{const a=document.createElement('a');a.download='';a.href='/api/miner-download';document.body.append(a);a.click();a.remove()})()");
                        }
                    };
                    poll.Start();
                }
                web.Navigate(Origin+Page);
            } catch(Exception err){
                Environment.ExitCode=2;
                if(!check)MessageBox.Show("Cannot start "+Product+". Install Microsoft Edge WebView2 Runtime and start the local Orethium node.\n"+err.Message,Text);
                Close();
            }
        };
    }
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    internal static void Run(bool test) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if(test) Environment.ExitCode=1;
        using(var app=new OrethiumApp(test)) Application.Run(app);
    }
}

// Check dependencies before the WebView or signing dialog is constructed.
// This assumes the executable itself came from a trusted source.
internal static class Package {
    internal static readonly Dictionary<string,byte[]> Files = new Dictionary<string,byte[]>(StringComparer.Ordinal);

    static void Verify(List<FileStream> libraries) {
        // Developer overrides must not attach a debugger, redirect the profile
        // or select another browser binary for the signing view.
        foreach (string name in new [] {
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
            "WEBVIEW2_USER_DATA_FOLDER", "WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER",
            "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER"
        }) {
            if(!String.IsNullOrEmpty(Environment.GetEnvironmentVariable(name)))
                throw new InvalidDataException();
        }
        var required = new HashSet<string>(StringComparer.Ordinal) {
            "Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll",
#if WALLET
            "oth_wallet.dll",
#endif
        };
        foreach(string file in Directory.EnumerateFiles(AppDomain.CurrentDomain.BaseDirectory, "*.dll")) {
            if(!required.Contains(Path.GetFileName(file)))throw new InvalidDataException();
        }
        using(var pins=new StreamReader(typeof(Package).Assembly.GetManifestResourceStream("orethium.pins")))
        using(var sha=SHA256.Create()) {
            string row;
            while((row=pins.ReadLine())!=null) {
                if(row.Length<=65 || row[64]!=' ')throw new InvalidDataException();
                string path=row.Substring(65);
                bool asset=path.StartsWith("web/",StringComparison.Ordinal);
                if(!asset && !required.Remove(path))throw new InvalidDataException();
                string file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,path);
                if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0) throw new InvalidDataException();
                var input=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.Read);
                try {
                    if(input.Length>64*1024*1024)throw new InvalidDataException();
                    byte[] digest;
                    if(asset) {
                        // Serve only the exact bytes checked here, including after a disk change.
                        byte[] bytes=new byte[(int)input.Length];
                        int n=0;
                        while(n<bytes.Length) {
                            int count=input.Read(bytes,n,bytes.Length-n);
                            if(count==0)throw new EndOfStreamException();
                            n+=count;
                        }
                        digest=sha.ComputeHash(bytes);
                        Files.Add(path.Substring(3),bytes);
                    } else {
                        digest=sha.ComputeHash(input);
                        libraries.Add(input);
                        input=null;
                    }
                    if(BitConverter.ToString(digest).Replace("-","")!=row.Substring(0,64))
                        throw new InvalidDataException();
                } finally {if(input!=null)input.Dispose();}
            }
        }
        if(required.Count!=0 || !Files.ContainsKey("/index.html"))throw new InvalidDataException();
    }

    [STAThread] static void Main(string[] args) {
        bool verifyOnly=args.Length==1 && args[0]=="--verify-package";
        bool test=args.Length==1 && args[0]=="--self-test";
        var libraries=new List<FileStream>();
        try {
            try { Verify(libraries); }
            catch(Exception) {
                Environment.ExitCode=5;
                if(!test && !verifyOnly)MessageBox.Show("Check your Orethium files and remove WebView2 developer overrides before starting. Verify your download and extract a fresh copy.","Orethium");
                return;
            }
            if(!verifyOnly)OrethiumApp.Run(test);
        } finally {
            foreach(var stream in libraries)stream.Dispose();
        }
    }
}
