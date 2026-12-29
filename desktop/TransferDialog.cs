#if WALLET
// A separate native surface handles encrypted JSON and user approval. It has
// no navigation, message channel to the WebView, networking or clipboard API.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;
using Orethium;

internal sealed class TransferDialog : Form {
    private static readonly Color Night = Color.FromArgb(10,16,34);
    private static readonly Color Panel = Color.FromArgb(23,33,56);
    private static readonly Color Mint = Color.FromArgb(91,238,211);
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    private readonly TextBox summary = new TextBox();
    private readonly TextBox password = new TextBox();
    private readonly Button selectBackup = ActionButton("01   ENCRYPTED BACKUP");
    private readonly Button selectOrder = ActionButton("02   UNSIGNED REQUEST");
    private readonly Button approve = ActionButton("SIGN TRANSFER");
    private readonly Button save = ActionButton("SAVE SIGNED JSON");
    private readonly Label info = new Label();
    private string backup, order;
    private byte[] reviewed, receipt;
    private bool working;

    private static Button ActionButton(string label) {
        var b = new Button { Dock=DockStyle.Fill, Text=label, ForeColor=Mint, BackColor=Panel,
            FlatStyle=FlatStyle.Flat, Cursor=Cursors.Hand, Margin=new Padding(4) };
        b.FlatAppearance.BorderColor=Color.FromArgb(58,84,112);
        return b;
    }
    internal static void CheckLibrary() {
        try {
            OthWallet.Handoff(new byte[0],Utf8.GetBytes("[]"));
            throw new InvalidOperationException("The wallet accepted an invalid order.");
        } catch (ArgumentException) { /* The library must reject a malformed order. */ }
    }
    internal TransferDialog() {
        Text="ORETHIUM   /   OFFLINE TRANSFER";
        StartPosition=FormStartPosition.CenterParent;
        BackColor=Night;
        ForeColor=Color.White;
        Size=new Size(740,680);
        MinimumSize=new Size(540,540);
        Font=new Font("Consolas",10);
        var ui=new TableLayoutPanel { Dock=DockStyle.Fill, Padding=new Padding(16), ColumnCount=2, RowCount=6 };
        ui.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,50));
        ui.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,50));
        foreach(int height in new int[]{42,56,0,58,36,54})
            ui.RowStyles.Add(height==0 ? new RowStyle(SizeType.Percent,100) : new RowStyle(SizeType.Absolute,height));
        var title=new Label { Text="ORETHIUM    /    RUST    /    HYBRID 04", Dock=DockStyle.Fill,
            ForeColor=Mint, TextAlign=ContentAlignment.MiddleLeft, Font=new Font("Consolas",14) };
        ui.Controls.Add(title,0,0); ui.SetColumnSpan(title,2);
        ui.Controls.Add(selectBackup,0,1); ui.Controls.Add(selectOrder,1,1);
        summary.Dock=DockStyle.Fill; summary.Multiline=true; summary.ReadOnly=true;
        summary.BackColor=Panel; summary.ForeColor=Color.White; summary.BorderStyle=BorderStyle.FixedSingle;
        summary.ScrollBars=ScrollBars.Vertical; summary.Font=new Font("Consolas",11);
        summary.Text="Choose an OTH-LOCAL-2-4 encrypted wallet and a direct OTH-REQUEST-1 transfer. Check the recipient, network and nonce on a trusted display before entering your password.";
        ui.Controls.Add(summary,0,2); ui.SetColumnSpan(summary,2);
        info.Dock=DockStyle.Fill; info.ForeColor=Color.FromArgb(255,208,114);
        info.TextAlign=ContentAlignment.MiddleLeft; info.Text="TEST OTH ONLY   /   NOTHING IS BROADCAST";
        ui.Controls.Add(info,0,3); ui.SetColumnSpan(info,2);
        ui.Controls.Add(new Label { Text="WALLET PASSWORD", Dock=DockStyle.Fill },0,4);
        password.UseSystemPasswordChar=true; password.ShortcutsEnabled=false;
        password.Dock=DockStyle.Fill; password.MaxLength=256;
        ui.Controls.Add(password,1,4);
        ui.Controls.Add(approve,0,5); ui.Controls.Add(save,1,5);
        Controls.Add(ui);
        selectBackup.Click+=(s,e)=>Choose(true);
        selectOrder.Click+=(s,e)=>Choose(false);
        approve.Click+=(s,e)=>Sign();
        save.Click+=(s,e)=>Export();
        password.TextChanged+=(s,e)=>RefreshStates();
        FormClosed+=(s,e)=>{password.Clear(); reviewed=null; receipt=null; backup=null; order=null;};
        RefreshStates();
    }

    private void RefreshStates() {
        selectBackup.Enabled=selectOrder.Enabled=!working;
        password.Enabled=reviewed!=null && !working && receipt==null;
        approve.Enabled=password.Enabled && password.TextLength>0;
        save.Enabled=receipt!=null && !working;
    }

    private void Choose(bool isBackup) {
        if(working)return;
        using(var picker=new OpenFileDialog { CheckFileExists=true, Multiselect=false, RestoreDirectory=true,
            Filter="Orethium JSON (*.json)|*.json", Title=isBackup?"Choose encrypted Suite 04 wallet":"Choose unsigned transfer" }) {
            if(picker.ShowDialog(this)!=DialogResult.OK)return;
            reviewed=receipt=null;
            password.Clear(); summary.Clear();
            if(isBackup)backup=null; else order=null;
            try {
                using(var file=picker.OpenFile()) {
                    if(file.Length<1 || file.Length>4096)throw new InvalidDataException();
                    using(var reader=new StreamReader(file,Utf8,false)) {
                        string json=reader.ReadToEnd().TrimStart('\uFEFF');
                        if(isBackup)backup=json; else order=json;
                    }
                }
                if(backup==null || order==null) {
                    info.Text=backup==null?"CHOOSE THE ENCRYPTED BACKUP":"CHOOSE THE UNSIGNED REQUEST";
                    return;
                }
                byte[] input=Utf8.GetBytes("["+backup+","+order+"]");
                byte[] review=OthWallet.Handoff(new byte[0],input);
                summary.Text=Utf8.GetString(review,64,review.Length-64).Replace("\n",Environment.NewLine);
                reviewed=new byte[64+input.Length];
                Buffer.BlockCopy(review,0,reviewed,0,64);
                Buffer.BlockCopy(input,0,reviewed,64,input.Length);
                info.Text="REVIEW THE FULL TRANSFER AND VERIFY ALL FIELDS BEFORE SIGNING.";
            } catch (Exception) {
                reviewed=null;
                info.Text="CANNOT REVIEW. CHECK THE FILES AND NATIVE LIBRARY.";
            } finally {
                selectBackup.Text=backup==null?"01   ENCRYPTED BACKUP":"01   BACKUP LOADED";
                selectOrder.Text=order==null?"02   UNSIGNED REQUEST":"02   REQUEST LOADED";
                RefreshStates();
            }
        }
    }
    private void Sign() {
        if(!approve.Enabled || working || reviewed==null)return;
        byte[] raw=Utf8.GetBytes(password.Text);
        password.Clear();
        var frozen=reviewed;
        working=true;
        RefreshStates();
        info.Text="CHECKING PASSWORD AND BOTH SIGNATURES...";
        var task=new System.Threading.Thread(delegate() {
            byte[] signed=null;
            try {signed=OthWallet.Handoff(raw,frozen);}
            catch (Exception) { /* Keep native failures and password errors private. */ }
            finally {Array.Clear(raw,0,raw.Length);}
            try {
                BeginInvoke(new Action(delegate {
                    if(IsDisposed || Disposing || frozen!=reviewed)return;
                    working=false;
                    receipt=signed;
                    info.Text=signed==null?"SIGNING FAILED. VERIFY THE BACKUP AND PASSWORD.":"SIGNED. SAVE THE JSON AND SUBMIT THROUGH HANDOFF.";
                    RefreshStates();
                }));
            } catch(InvalidOperationException) { /* Closed or locked. Discard the result. */ }
        },4*1024*1024);
        task.IsBackground=true;
        task.Start();
    }
    private void Export() {
        if(receipt==null || working)return;
        using(var picker=new SaveFileDialog { Filter="Orethium JSON (*.json)|*.json", FileName="OTH-signed.json",
            RestoreDirectory=true, OverwritePrompt=true, AddExtension=true }) {
            if(picker.ShowDialog(this)!=DialogResult.OK || receipt==null)return;
            try {
                // Never replace an existing file, even a selected backup.
                using(var file=new FileStream(picker.FileName,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    file.Write(receipt,0,receipt.Length);
                }
                info.Text="SIGNED JSON SAVED. VERIFY THE RECEIPT AFTER SUBMISSION.";
            } catch (Exception) { info.Text="CHOOSE A NEW WRITABLE FILE NAME."; }
        }
    }
}
#endif
