param(
    [switch]$SmokeTest
)

$ErrorActionPreference = 'Stop'

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

Add-Type -ReferencedAssemblies @(
    'System.Windows.Forms',
    'System.Drawing',
    'System.Web.Extensions',
    'UIAutomationClient',
    'UIAutomationTypes',
    'WindowsBase'
) -TypeDefinition @'
using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace WorkspaceFilesPopover
{
    public class PopoverItem
    {
        public string label;
        public string sublabel;
        public bool disambiguate;
        public string name;
        public string path;
        public string ext;
        public string viewKind;
        public int line;
        public int page;
        public string markdownLink;
    }

    internal sealed class PopoverRowView
    {
        public PopoverItem Item;
        public Rectangle RowBounds;
        public Rectangle OpenBtnBounds;
        public Rectangle CopyBtnBounds;
        public Rectangle CloseBtnBounds;
    }

    internal sealed class ClipboardBackup
    {
        public bool HasText;
        public string Text;
        public bool HasFiles;
        public StringCollection Files;
        public bool HasImage;
        public Image Img;
        public bool WasEmpty;
    }

    public sealed class PopoverHost
    {
        private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public INPUTUNION u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct INPUTUNION
        {
            [FieldOffset(0)]
            public MOUSEINPUT mi;
            [FieldOffset(0)]
            public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        private const int WH_MOUSE_LL = 14;
        private const int WM_LBUTTONDOWN = 0x0201;
        private const int WM_LBUTTONUP = 0x0202;
        private const int WM_RBUTTONDOWN = 0x0204;
        private const int WM_MOUSEWHEEL = 0x020A;

        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const ushort VK_CONTROL = 0x11;
        private const ushort VK_SHIFT = 0x10;
        private const ushort VK_MENU = 0x12;
        private const ushort VK_LBUTTON = 0x01;
        private const ushort VK_C = 0x43;
        private const ushort VK_V = 0x56;

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        private static extern uint GetClipboardSequenceNumber();

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        private sealed class PopoverForm : Form
        {
            private const int WS_EX_NOACTIVATE = 0x08000000;
            private const int WS_EX_TOOLWINDOW = 0x00000080;
            private const int WS_EX_TOPMOST = 0x00000008;
            private const int WM_MOUSEACTIVATE = 0x0021;
            private const int MA_NOACTIVATE = 3;
            private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;

            [DllImport("dwmapi.dll")]
            private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

            private readonly PopoverHost _host;
            private readonly List<PopoverItem> _items = new List<PopoverItem>();
            private readonly List<PopoverRowView> _rows = new List<PopoverRowView>();
            private readonly System.Windows.Forms.Timer _autoHideTimer;
            private readonly System.Windows.Forms.Timer _copiedResetTimer;
            private readonly ToolTip _toolTip;

            private string _theme = "light";
            private int _hoveredRow = -1;
            private string _hoveredBtn = "";
            private int _copiedRow = -1;
            private bool _mouseInside = false;
            private string _lastTooltipText = "";

            public PopoverForm(PopoverHost host)
            {
                _host = host;
                this.FormBorderStyle = FormBorderStyle.None;
                this.ShowInTaskbar = false;
                this.TopMost = true;
                this.StartPosition = FormStartPosition.Manual;
                this.DoubleBuffered = true;
                this.SetStyle(
                    ControlStyles.AllPaintingInWmPaint |
                    ControlStyles.UserPaint |
                    ControlStyles.OptimizedDoubleBuffer |
                    ControlStyles.ResizeRedraw,
                    true
                );

                _toolTip = new ToolTip();
                _toolTip.InitialDelay = 450;
                _toolTip.ReshowDelay = 200;

                _autoHideTimer = new System.Windows.Forms.Timer();
                _autoHideTimer.Interval = 4500;
                _autoHideTimer.Tick += delegate(object sender, EventArgs e)
                {
                    if (!_mouseInside)
                    {
                        HidePopover();
                    }
                };

                _copiedResetTimer = new System.Windows.Forms.Timer();
                _copiedResetTimer.Interval = 650;
                _copiedResetTimer.Tick += delegate(object sender, EventArgs e)
                {
                    _copiedResetTimer.Stop();
                    _copiedRow = -1;
                    HidePopover();
                };
            }

            protected override bool ShowWithoutActivation
            {
                get { return true; }
            }

            protected override CreateParams CreateParams
            {
                get
                {
                    CreateParams cp = base.CreateParams;
                    cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
                    return cp;
                }
            }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == WM_MOUSEACTIVATE)
                {
                    m.Result = (IntPtr)MA_NOACTIVATE;
                    return;
                }
                base.WndProc(ref m);
            }

            protected override void OnHandleCreated(EventArgs e)
            {
                base.OnHandleCreated(e);
                try
                {
                    int pref = 2; // DWMWCP_ROUND
                    DwmSetWindowAttribute(this.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
                }
                catch { }
            }

            public bool ContainsScreenPoint(int x, int y)
            {
                if (!this.Visible) return false;
                return this.Bounds.Contains(x, y);
            }

            private float GetScale()
            {
                float dpi = 96.0f;
                try { dpi = this.DeviceDpi; } catch { dpi = 96.0f; }
                if (dpi <= 0.0f) dpi = 96.0f;
                return dpi / 96.0f;
            }

            private int S(float px)
            {
                return (int)Math.Round(px * GetScale());
            }

            public void ShowItems(List<PopoverItem> items, int cursorX, int cursorY, string theme)
            {
                _copiedResetTimer.Stop();
                _copiedRow = -1;
                _hoveredRow = -1;
                _hoveredBtn = "";
                _lastTooltipText = "";
                _mouseInside = false;

                _items.Clear();
                if (items != null)
                {
                    int limit = Math.Min(6, items.Count);
                    for (int i = 0; i < limit; i++)
                    {
                        if (items[i] != null) _items.Add(items[i]);
                    }
                }
                if (_items.Count == 0)
                {
                    HidePopover();
                    return;
                }
                _theme = string.Equals(theme, "dark", StringComparison.OrdinalIgnoreCase) ? "dark" : "light";

                int width = S(476);
                int padY = S(6);
                int rowH = S(36);
                int height = padY * 2 + _items.Count * rowH;

                Rectangle workArea = Screen.FromPoint(new Point(cursorX, cursorY)).WorkingArea;
                int offset = S(16);
                int left = cursorX - width / 4;
                if (left + width > workArea.Right - S(8)) left = workArea.Right - width - S(8);
                if (left < workArea.Left + S(8)) left = workArea.Left + S(8);

                int top = cursorY + offset;
                if (top + height > workArea.Bottom - S(8))
                {
                    top = cursorY - height - offset;
                }
                if (top < workArea.Top + S(8)) top = workArea.Top + S(8);

                this.SetBounds(left, top, width, height);
                RebuildRowRects();
                if (!this.Visible)
                {
                    this.Show();
                }
                this.Invalidate();

                _autoHideTimer.Stop();
                _autoHideTimer.Start();
            }

            public void HidePopover()
            {
                _autoHideTimer.Stop();
                _copiedResetTimer.Stop();
                _mouseInside = false;
                _hoveredRow = -1;
                _hoveredBtn = "";
                if (this.Visible)
                {
                    this.Hide();
                }
            }

            private void RebuildRowRects()
            {
                _rows.Clear();
                int padX = S(8);
                int padY = S(6);
                int rowH = S(36);
                int w = this.ClientSize.Width;

                int closeW = S(22);
                int copyW = S(70);
                int openW = S(82);
                int gap = S(6);

                for (int i = 0; i < _items.Count; i++)
                {
                    int top = padY + i * rowH;
                    Rectangle rowRect = new Rectangle(padX, top, w - padX * 2, rowH);
                    int btnH = S(24);
                    int btnY = top + (rowH - btnH) / 2;

                    Rectangle closeRect = Rectangle.Empty;
                    int rightEdge = w - padX - S(4);
                    if (i == 0)
                    {
                        closeRect = new Rectangle(rightEdge - closeW, btnY, closeW, btnH);
                        rightEdge -= (closeW + S(4));
                    }

                    Rectangle copyRect = new Rectangle(rightEdge - copyW, btnY, copyW, btnH);
                    rightEdge -= (copyW + gap);

                    Rectangle openRect = new Rectangle(rightEdge - openW, btnY, openW, btnH);

                    PopoverRowView rv = new PopoverRowView();
                    rv.Item = _items[i];
                    rv.RowBounds = rowRect;
                    rv.OpenBtnBounds = openRect;
                    rv.CopyBtnBounds = copyRect;
                    rv.CloseBtnBounds = closeRect;
                    _rows.Add(rv);
                }
            }

            protected override void OnMouseMove(MouseEventArgs e)
            {
                base.OnMouseMove(e);
                _mouseInside = true;
                _autoHideTimer.Stop();

                int nextRow = -1;
                string nextBtn = "";
                string tip = "";

                for (int i = 0; i < _rows.Count; i++)
                {
                    PopoverRowView rv = _rows[i];
                    if (rv.OpenBtnBounds.Contains(e.Location))
                    {
                        nextRow = i;
                        nextBtn = "open";
                        break;
                    }
                    if (rv.CopyBtnBounds.Contains(e.Location))
                    {
                        nextRow = i;
                        nextBtn = "copy";
                        break;
                    }
                    if (!rv.CloseBtnBounds.IsEmpty && rv.CloseBtnBounds.Contains(e.Location))
                    {
                        nextRow = i;
                        nextBtn = "close";
                        break;
                    }
                    if (rv.RowBounds.Contains(e.Location))
                    {
                        nextRow = i;
                        nextBtn = "row";
                        tip = rv.Item.path ?? rv.Item.label ?? "";
                        break;
                    }
                }

                if (nextRow != _hoveredRow || nextBtn != _hoveredBtn)
                {
                    _hoveredRow = nextRow;
                    _hoveredBtn = nextBtn;
                    this.Cursor = (nextBtn == "open" || nextBtn == "copy" || nextBtn == "close")
                        ? Cursors.Hand
                        : Cursors.Default;
                    this.Invalidate();
                }

                if (!string.Equals(tip, _lastTooltipText, StringComparison.Ordinal))
                {
                    _lastTooltipText = tip;
                    if (!string.IsNullOrEmpty(tip))
                    {
                        _toolTip.SetToolTip(this, tip);
                    }
                    else
                    {
                        _toolTip.SetToolTip(this, null);
                    }
                }
            }

            protected override void OnMouseLeave(EventArgs e)
            {
                base.OnMouseLeave(e);
                _mouseInside = false;
                _hoveredRow = -1;
                _hoveredBtn = "";
                this.Cursor = Cursors.Default;
                this.Invalidate();
                if (this.Visible)
                {
                    _autoHideTimer.Stop();
                    _autoHideTimer.Start();
                }
            }

            protected override void OnMouseUp(MouseEventArgs e)
            {
                base.OnMouseUp(e);
                if (e.Button != MouseButtons.Left) return;

                for (int i = 0; i < _rows.Count; i++)
                {
                    PopoverRowView rv = _rows[i];
                    if (!rv.CloseBtnBounds.IsEmpty && rv.CloseBtnBounds.Contains(e.Location))
                    {
                        HidePopover();
                        return;
                    }
                    if (rv.OpenBtnBounds.Contains(e.Location))
                    {
                        _host.EmitOpen(rv.Item);
                        HidePopover();
                        return;
                    }
                    if (rv.CopyBtnBounds.Contains(e.Location))
                    {
                        string linkText = rv.Item.markdownLink;
                        if (string.IsNullOrEmpty(linkText)) linkText = rv.Item.path;
                        if (!string.IsNullOrEmpty(linkText))
                        {
                            _host.WriteTextToClipboardSafe(linkText);
                            _copiedRow = i;
                            this.Invalidate();
                            _copiedResetTimer.Stop();
                            _copiedResetTimer.Start();
                        }
                        return;
                    }
                }
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                base.OnPaint(e);
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

                bool dark = string.Equals(_theme, "dark", StringComparison.OrdinalIgnoreCase);
                Color bgCol = dark ? Color.FromArgb(31, 33, 37) : Color.FromArgb(255, 255, 255);
                Color borderCol = dark ? Color.FromArgb(52, 56, 65) : Color.FromArgb(222, 226, 232);
                Color textCol = dark ? Color.FromArgb(229, 231, 235) : Color.FromArgb(29, 31, 33);
                Color mutedCol = dark ? Color.FromArgb(157, 164, 176) : Color.FromArgb(93, 103, 111);
                Color accentBg = dark ? Color.FromArgb(232, 234, 237) : Color.FromArgb(32, 33, 36);
                Color accentHover = dark ? Color.FromArgb(255, 255, 255) : Color.FromArgb(52, 54, 58);
                Color accentFg = dark ? Color.FromArgb(24, 25, 28) : Color.White;
                Color btnBg = dark ? Color.FromArgb(44, 47, 54) : Color.FromArgb(243, 244, 246);
                Color btnHover = dark ? Color.FromArgb(56, 60, 69) : Color.FromArgb(231, 234, 238);
                Color rowSep = dark ? Color.FromArgb(42, 45, 52) : Color.FromArgb(240, 242, 245);

                g.Clear(bgCol);
                using (Pen borderPen = new Pen(borderCol, 1.0f))
                {
                    g.DrawRectangle(borderPen, 0, 0, this.ClientSize.Width - 1, this.ClientSize.Height - 1);
                }

                float scale = GetScale();
                using (Font labelFont = new Font("Microsoft YaHei UI", 12.5f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                using (Font subFont = new Font("Microsoft YaHei UI", 11.0f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                using (Font btnFont = new Font("Microsoft YaHei UI", 11.5f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                using (Font badgeFont = new Font("Consolas", 10.0f * scale, FontStyle.Bold, GraphicsUnit.Pixel))
                {
                    for (int i = 0; i < _rows.Count; i++)
                    {
                        PopoverRowView rv = _rows[i];
                        if (i > 0)
                        {
                            using (Pen sepPen = new Pen(rowSep, 1.0f))
                            {
                                g.DrawLine(sepPen, rv.RowBounds.Left + S(4), rv.RowBounds.Top, rv.RowBounds.Right - S(4), rv.RowBounds.Top);
                            }
                        }

                        // Badge
                        string ext = (rv.Item.ext ?? "").ToLowerInvariant();
                        string badgeText = "FILE";
                        Color badgeBg = dark ? Color.FromArgb(46, 49, 56) : Color.FromArgb(240, 241, 244);
                        Color badgeFg = mutedCol;
                        if (ext == ".pdf")
                        {
                            badgeText = "PDF";
                        }
                        else if (ext == ".md" || ext == ".markdown" || ext == ".mdx")
                        {
                            badgeText = "MD";
                        }
                        else if (ext.Length > 1)
                        {
                            badgeText = ext.Substring(1).ToUpperInvariant();
                            if (badgeText.Length > 4) badgeText = badgeText.Substring(0, 4);
                        }

                        int badgeW = S(34);
                        int badgeH = S(20);
                        Rectangle badgeRect = new Rectangle(rv.RowBounds.Left + S(2), rv.RowBounds.Top + (rv.RowBounds.Height - badgeH) / 2, badgeW, badgeH);
                        using (SolidBrush bb = new SolidBrush(badgeBg))
                        {
                            FillRoundedRect(g, bb, badgeRect, S(4));
                        }
                        TextRenderer.DrawText(
                            g,
                            badgeText,
                            badgeFont,
                            badgeRect,
                            badgeFg,
                            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding
                        );

                        // Label (+ optional muted parent directory disambiguation when duplicates exist)
                        int labelX = badgeRect.Right + S(8);
                        int labelRight = rv.OpenBtnBounds.Left - S(8);
                        int availW = Math.Max(20, labelRight - labelX);
                        string displayLabel = rv.Item.label;
                        if (string.IsNullOrEmpty(displayLabel)) displayLabel = rv.Item.name;
                        string subText = (rv.Item.disambiguate && !string.IsNullOrEmpty(rv.Item.sublabel)) ? rv.Item.sublabel : "";
                        if (!string.IsNullOrEmpty(subText) && availW >= S(120))
                        {
                            Size mainSz = TextRenderer.MeasureText(g, displayLabel, labelFont, new Size(availW, rv.RowBounds.Height), TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
                            int mainW = Math.Min(mainSz.Width + S(6), Math.Max(S(64), availW - S(74)));
                            Rectangle mainRect = new Rectangle(labelX, rv.RowBounds.Top, mainW, rv.RowBounds.Height);
                            TextRenderer.DrawText(
                                g,
                                displayLabel,
                                labelFont,
                                mainRect,
                                textCol,
                                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding
                            );
                            int subX = mainRect.Right + S(2);
                            if (labelRight - subX > S(36))
                            {
                                Rectangle subRect = new Rectangle(subX, rv.RowBounds.Top, labelRight - subX, rv.RowBounds.Height);
                                TextRenderer.DrawText(
                                    g,
                                    subText,
                                    subFont,
                                    subRect,
                                    mutedCol,
                                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.PathEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding
                                );
                            }
                        }
                        else
                        {
                            Rectangle labelRect = new Rectangle(labelX, rv.RowBounds.Top, availW, rv.RowBounds.Height);
                            TextRenderer.DrawText(
                                g,
                                displayLabel,
                                labelFont,
                                labelRect,
                                textCol,
                                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding
                            );
                        }

                        // Open button
                        bool openHot = (_hoveredRow == i && _hoveredBtn == "open");
                        using (SolidBrush ob = new SolidBrush(openHot ? accentHover : accentBg))
                        {
                            FillRoundedRect(g, ob, rv.OpenBtnBounds, S(4));
                        }
                        TextRenderer.DrawText(
                            g,
                            "\u5728\u53F3\u4FA7\u6253\u5F00",
                            btnFont,
                            rv.OpenBtnBounds,
                            accentFg,
                            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding
                        );

                        // Copy button
                        bool copyHot = (_hoveredRow == i && _hoveredBtn == "copy");
                        bool isCopied = (_copiedRow == i);
                        using (SolidBrush cb = new SolidBrush(copyHot ? btnHover : btnBg))
                        {
                            FillRoundedRect(g, cb, rv.CopyBtnBounds, S(4));
                        }
                        using (Pen cp = new Pen(borderCol, 1.0f))
                        {
                            DrawRoundedRect(g, cp, rv.CopyBtnBounds, S(4));
                        }
                        TextRenderer.DrawText(
                            g,
                            isCopied ? "\u5DF2\u590D\u5236" : "\u590D\u5236\u94FE\u63A5",
                            btnFont,
                            rv.CopyBtnBounds,
                            isCopied ? (dark ? Color.FromArgb(110, 231, 168) : Color.FromArgb(22, 163, 74)) : textCol,
                            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding
                        );

                        // Close button
                        if (!rv.CloseBtnBounds.IsEmpty)
                        {
                            bool closeHot = (_hoveredRow == i && _hoveredBtn == "close");
                            if (closeHot)
                            {
                                using (SolidBrush xb = new SolidBrush(btnHover))
                                {
                                    FillRoundedRect(g, xb, rv.CloseBtnBounds, S(4));
                                }
                            }
                            TextRenderer.DrawText(
                                g,
                                "\u00D7",
                                labelFont,
                                rv.CloseBtnBounds,
                                closeHot ? textCol : mutedCol,
                                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding
                            );
                        }
                    }
                }
            }

            private static GraphicsPath CreateRoundedPath(Rectangle rect, int radius)
            {
                GraphicsPath path = new GraphicsPath();
                int d = Math.Max(2, radius * 2);
                Rectangle arc = new Rectangle(rect.Location, new Size(d, d));
                path.AddArc(arc, 180, 90);
                arc.X = rect.Right - d;
                path.AddArc(arc, 270, 90);
                arc.Y = rect.Bottom - d;
                path.AddArc(arc, 0, 90);
                arc.X = rect.Left;
                path.AddArc(arc, 90, 90);
                path.CloseFigure();
                return path;
            }

            private static void FillRoundedRect(Graphics g, Brush brush, Rectangle rect, int radius)
            {
                using (GraphicsPath path = CreateRoundedPath(rect, radius))
                {
                    g.FillPath(brush, path);
                }
            }

            private static void DrawRoundedRect(Graphics g, Pen pen, Rectangle rect, int radius)
            {
                Rectangle r = new Rectangle(rect.X, rect.Y, Math.Max(1, rect.Width - 1), Math.Max(1, rect.Height - 1));
                using (GraphicsPath path = CreateRoundedPath(r, radius))
                {
                    g.DrawPath(pen, path);
                }
            }
        }

        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly StreamWriter _stdout;
        private readonly StreamReader _stdin;
        private readonly object _outLock = new object();

        private PopoverForm _form;
        private IntPtr _hookId = IntPtr.Zero;
        private LowLevelMouseProc _hookProcDelegate;
        private System.Windows.Forms.Timer _captureTimer;

        private bool _hasDown = false;
        private POINT _downPt;
        private int _downTick = 0;
        private POINT _lastUpPt;
        private int _lastUpTick = 0;
        private POINT _pendingTriggerPt;
        private int _lastTriggerSeqTick = 0;
        private int _captureInFlight = 0;
        private volatile bool _watchEnabled = true;
        private volatile int _suppressUntilTick = 0;
        private volatile bool _calibratingChatAnchor = false;
        private int _calibrateExpireTick = 0;

        public PopoverHost()
        {
            _json.MaxJsonLength = 4 * 1024 * 1024;
            Encoding utf8 = new UTF8Encoding(false);
            _stdout = new StreamWriter(Console.OpenStandardOutput(), utf8);
            _stdout.AutoFlush = true;
            _stdin = new StreamReader(Console.OpenStandardInput(), utf8);
        }

        public void Run(bool smokeTest)
        {
            try
            {
                SetProcessDpiAwarenessContext(new IntPtr(-4));
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _form = new PopoverForm(this);
            IntPtr dummyHandle = _form.Handle; // force handle creation for BeginInvoke

            _captureTimer = new System.Windows.Forms.Timer();
            _captureTimer.Interval = 65;
            _captureTimer.Tick += delegate(object sender, EventArgs e)
            {
                _captureTimer.Stop();
                HandleSelectionCaptureTick();
            };

            if (!smokeTest)
            {
                _hookProcDelegate = new LowLevelMouseProc(HookCallback);
                using (Process curProcess = Process.GetCurrentProcess())
                using (ProcessModule curModule = curProcess.MainModule)
                {
                    IntPtr hMod = GetModuleHandle(curModule.ModuleName);
                    _hookId = SetWindowsHookEx(WH_MOUSE_LL, _hookProcDelegate, hMod, 0);
                }
            }

            Thread readerThread = new Thread(new ThreadStart(StdinLoop));
            readerThread.IsBackground = true;
            readerThread.Start();

            Dictionary<string, object> ready = new Dictionary<string, object>();
            ready["type"] = "ready";
            ready["pid"] = Process.GetCurrentProcess().Id;
            ready["hookInstalled"] = (_hookId != IntPtr.Zero);
            EmitJson(ready);

            try
            {
                Application.Run();
            }
            finally
            {
                if (_hookId != IntPtr.Zero)
                {
                    UnhookWindowsHookEx(_hookId);
                    _hookId = IntPtr.Zero;
                }
            }
        }

        private void EmitJson(Dictionary<string, object> obj)
        {
            try
            {
                string line = _json.Serialize(obj);
                lock (_outLock)
                {
                    _stdout.WriteLine(line);
                }
            }
            catch { }
        }

        public void EmitOpen(PopoverItem item)
        {
            if (item == null) return;
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "open";
            msg["path"] = item.path ?? "";
            msg["name"] = item.name ?? "";
            msg["line"] = item.line;
            msg["page"] = item.page;
            EmitJson(msg);
        }

        private void StdinLoop()
        {
            try
            {
                string line;
                while ((line = _stdin.ReadLine()) != null)
                {
                    string trimmed = line.Trim();
                    if (trimmed.Length == 0) continue;
                    try
                    {
                        Dictionary<string, object> cmd = _json.Deserialize<Dictionary<string, object>>(trimmed);
                        if (cmd != null) DispatchCommand(cmd);
                    }
                    catch { }
                }
            }
            catch { }
            InvokeOnUi(delegate()
            {
                Application.ExitThread();
            });
        }

        private void InvokeOnUi(MethodInvoker action)
        {
            try
            {
                if (_form != null && !_form.IsDisposed && _form.IsHandleCreated)
                {
                    _form.BeginInvoke(action);
                }
            }
            catch { }
        }

        private void DispatchCommand(Dictionary<string, object> cmd)
        {
            object typeObj;
            if (!cmd.TryGetValue("type", out typeObj) || typeObj == null) return;
            string cmdType = Convert.ToString(typeObj);

            if (string.Equals(cmdType, "quit", StringComparison.OrdinalIgnoreCase))
            {
                InvokeOnUi(delegate()
                {
                    if (_form != null) _form.HidePopover();
                    Application.ExitThread();
                });
                return;
            }

            if (string.Equals(cmdType, "hide", StringComparison.OrdinalIgnoreCase))
            {
                InvokeOnUi(delegate()
                {
                    if (_form != null) _form.HidePopover();
                });
                return;
            }

            if (string.Equals(cmdType, "set_watch", StringComparison.OrdinalIgnoreCase))
            {
                _watchEnabled = ReadBool(cmd, "enabled", true);
                if (!_watchEnabled)
                {
                    InvokeOnUi(delegate()
                    {
                        if (_form != null) _form.HidePopover();
                    });
                }
                return;
            }

            if (string.Equals(cmdType, "suppress", StringComparison.OrdinalIgnoreCase))
            {
                int ms = ReadInt(cmd, "ms", 900);
                if (ms < 100) ms = 100;
                if (ms > 5000) ms = 5000;
                _suppressUntilTick = unchecked(Environment.TickCount + ms);
                InvokeOnUi(delegate()
                {
                    if (_captureTimer != null) _captureTimer.Stop();
                    if (_form != null) _form.HidePopover();
                });
                return;
            }

            if (string.Equals(cmdType, "calibrate_chat_input", StringComparison.OrdinalIgnoreCase))
            {
                _calibratingChatAnchor = true;
                _calibrateExpireTick = unchecked(Environment.TickCount + 12000);
                return;
            }

            if (string.Equals(cmdType, "paste_to_chat", StringComparison.OrdinalIgnoreCase))
            {
                string pasteText = ReadString(cmd, "text", "");
                bool preserveClip = ReadBool(cmd, "preserveClipboard", false);
                double anchorRx = ReadDouble(cmd, "anchorRx", 0.28);
                double anchorRy = ReadDouble(cmd, "anchorRy", 0.91);
                bool calibrated = ReadBool(cmd, "calibrated", false);
                StartPasteToChatWorker(pasteText, preserveClip, anchorRx, anchorRy, calibrated);
                return;
            }

            if (string.Equals(cmdType, "show", StringComparison.OrdinalIgnoreCase))
            {
                int x = ReadInt(cmd, "x", 200);
                int y = ReadInt(cmd, "y", 200);
                string theme = ReadString(cmd, "theme", "light");
                List<PopoverItem> items = new List<PopoverItem>();
                object itemsObj;
                if (cmd.TryGetValue("items", out itemsObj) && itemsObj is ArrayList)
                {
                    ArrayList rawList = (ArrayList)itemsObj;
                    foreach (object elem in rawList)
                    {
                        Dictionary<string, object> d = elem as Dictionary<string, object>;
                        if (d == null) continue;
                        PopoverItem it = new PopoverItem();
                        it.label = ReadString(d, "label", "");
                        it.sublabel = ReadString(d, "sublabel", "");
                        it.disambiguate = ReadBool(d, "disambiguate", false);
                        it.name = ReadString(d, "name", "");
                        it.path = ReadString(d, "path", "");
                        it.ext = ReadString(d, "ext", "");
                        it.viewKind = ReadString(d, "viewKind", "");
                        it.line = ReadInt(d, "line", 0);
                        it.page = ReadInt(d, "page", 0);
                        it.markdownLink = ReadString(d, "markdownLink", "");
                        if (!string.IsNullOrEmpty(it.path)) items.Add(it);
                    }
                }
                InvokeOnUi(delegate()
                {
                    if (_form != null) _form.ShowItems(items, x, y, theme);
                });
            }
        }

        private static string ReadString(Dictionary<string, object> d, string key, string fallback)
        {
            object v;
            if (d.TryGetValue(key, out v) && v != null) return Convert.ToString(v);
            return fallback;
        }

        private static int ReadInt(Dictionary<string, object> d, string key, int fallback)
        {
            object v;
            if (d.TryGetValue(key, out v) && v != null)
            {
                int parsed;
                if (int.TryParse(Convert.ToString(v), out parsed)) return parsed;
            }
            return fallback;
        }

        private static bool ReadBool(Dictionary<string, object> d, string key, bool fallback)
        {
            object v;
            if (d.TryGetValue(key, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool parsed;
                if (bool.TryParse(Convert.ToString(v), out parsed)) return parsed;
            }
            return fallback;
        }

        private static double ReadDouble(Dictionary<string, object> d, string key, double fallback)
        {
            object v;
            if (d.TryGetValue(key, out v) && v != null)
            {
                double parsed;
                if (double.TryParse(Convert.ToString(v), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out parsed)) return parsed;
            }
            return fallback;
        }

        private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                MSLLHOOKSTRUCT hs = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));

                if (msg == WM_LBUTTONDOWN)
                {
                    if (_calibratingChatAnchor)
                    {
                        if (unchecked(_calibrateExpireTick - Environment.TickCount) <= 0)
                        {
                            _calibratingChatAnchor = false;
                        }
                        else if (_form == null || !_form.ContainsScreenPoint(hs.pt.x, hs.pt.y))
                        {
                            RECT calRect;
                            if (IsForegroundAntigravity(out calRect))
                            {
                                int w = Math.Max(100, calRect.Right - calRect.Left);
                                int h = Math.Max(100, calRect.Bottom - calRect.Top);
                                double rx = Math.Min(0.98, Math.Max(0.02, (double)(hs.pt.x - calRect.Left) / w));
                                double ry = Math.Min(0.98, Math.Max(0.05, (double)(hs.pt.y - calRect.Top) / h));
                                _calibratingChatAnchor = false;
                                _suppressUntilTick = unchecked(Environment.TickCount + 700);
                                Dictionary<string, object> calMsg = new Dictionary<string, object>();
                                calMsg["type"] = "calibrated";
                                calMsg["rx"] = Math.Round(rx, 4);
                                calMsg["ry"] = Math.Round(ry, 4);
                                EmitJson(calMsg);
                            }
                        }
                    }

                    if (_form != null && _form.Visible && !_form.ContainsScreenPoint(hs.pt.x, hs.pt.y))
                    {
                        InvokeOnUi(delegate() { _form.HidePopover(); });
                    }
                    if (!_watchEnabled || (_form != null && _form.ContainsScreenPoint(hs.pt.x, hs.pt.y)))
                    {
                        _hasDown = false;
                    }
                    else
                    {
                        _hasDown = true;
                        _downPt = hs.pt;
                        _downTick = Environment.TickCount;
                    }
                }
                else if (msg == WM_LBUTTONUP)
                {
                    int upTick = Environment.TickCount;
                    if (_hasDown)
                    {
                        _hasDown = false;
                        if (_watchEnabled && unchecked(_suppressUntilTick - upTick) <= 0 && (_form == null || !_form.ContainsScreenPoint(hs.pt.x, hs.pt.y)))
                        {
                            long dx = (long)hs.pt.x - _downPt.x;
                            long dy = (long)hs.pt.y - _downPt.y;
                            int dur = unchecked(upTick - _downTick);
                            bool isDrag = (dx * dx + dy * dy) >= 64 && dur >= 25 && dur <= 8000;

                            long dblDx = (long)hs.pt.x - _lastUpPt.x;
                            long dblDy = (long)hs.pt.y - _lastUpPt.y;
                            int dblGap = unchecked(upTick - _lastUpTick);
                            bool isDoubleClick = (_lastUpTick != 0 && dblGap >= 20 && dblGap <= 480 && (dblDx * dblDx + dblDy * dblDy) <= 100);

                            _lastUpPt = hs.pt;
                            _lastUpTick = upTick;

                            if ((isDrag || isDoubleClick) && unchecked(upTick - _lastTriggerSeqTick) > 250)
                            {
                                _lastTriggerSeqTick = upTick;
                                _pendingTriggerPt = hs.pt;
                                InvokeOnUi(delegate()
                                {
                                    if (_captureTimer != null)
                                    {
                                        _captureTimer.Stop();
                                        _captureTimer.Start();
                                    }
                                });
                            }
                        }
                    }
                }
                else if (msg == WM_RBUTTONDOWN)
                {
                    if (_form != null && _form.Visible && !_form.ContainsScreenPoint(hs.pt.x, hs.pt.y))
                    {
                        InvokeOnUi(delegate() { _form.HidePopover(); });
                    }
                }
                else if (msg == WM_MOUSEWHEEL)
                {
                    if (_form != null && _form.Visible)
                    {
                        InvokeOnUi(delegate() { _form.HidePopover(); });
                    }
                }
            }
            return CallNextHookEx(_hookId, nCode, wParam, lParam);
        }

        private bool IsForegroundAntigravity(out RECT fgRect)
        {
            fgRect = new RECT();
            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg == IntPtr.Zero) return false;
                if (_form != null && _form.IsHandleCreated && fg == _form.Handle) return false;

                uint pid = 0;
                GetWindowThreadProcessId(fg, out pid);
                if (pid == 0) return false;

                using (Process proc = Process.GetProcessById((int)pid))
                {
                    string pname = proc.ProcessName ?? "";
                    if (pname.IndexOf("antigravity", StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        return false;
                    }
                }
                if (!GetWindowRect(fg, out fgRect)) return false;
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool AnyModifierOrMouseDown()
        {
            return ((GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0) ||
                   ((GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0) ||
                   ((GetAsyncKeyState(VK_MENU) & 0x8000) != 0) ||
                   ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0);
        }

        private void HandleSelectionCaptureTick()
        {
            if (!_watchEnabled || unchecked(_suppressUntilTick - Environment.TickCount) > 0) return;
            RECT fgRect;
            if (!IsForegroundAntigravity(out fgRect)) return;

            POINT pt = _pendingTriggerPt;
            // Ignore top titlebar region, right scrollbar edge, & our own popover
            if (pt.y < fgRect.Top + 36) return;
            if (pt.x >= fgRect.Right - 18) return;
            if (_form != null && _form.Visible && _form.ContainsScreenPoint(pt.x, pt.y)) return;

            if (Interlocked.CompareExchange(ref _captureInFlight, 1, 0) != 0) return;

            Thread worker = new Thread(delegate()
            {
                try
                {
                    CaptureSelectionWorker(pt);
                }
                finally
                {
                    Interlocked.Exchange(ref _captureInFlight, 0);
                }
            });
            worker.IsBackground = true;
            worker.SetApartmentState(ApartmentState.STA);
            worker.Start();
        }

        private void CaptureSelectionWorker(POINT pt)
        {
            string htmlText = "";
            string text = TryReadSelectionViaClipboard(out htmlText);
            if (string.IsNullOrEmpty(text)) return;
            string trimmed = text.Trim();
            if (trimmed.Length < 2) return;
            if (trimmed.Length > 1500) trimmed = trimmed.Substring(0, 1500);
            if (!_watchEnabled || unchecked(_suppressUntilTick - Environment.TickCount) > 0) return;
            string htmlOut = "";
            if (!string.IsNullOrEmpty(htmlText))
            {
                htmlOut = htmlText.Length > 32768 ? htmlText.Substring(0, 32768) : htmlText;
            }

            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "selection";
            msg["text"] = trimmed;
            if (!string.IsNullOrEmpty(htmlOut)) msg["html"] = htmlOut;
            msg["x"] = pt.x;
            msg["y"] = pt.y;
            EmitJson(msg);
        }

        private static ClipboardBackup SnapshotClipboard()
        {
            ClipboardBackup bak = new ClipboardBackup();
            try
            {
                if (Clipboard.ContainsText())
                {
                    bak.HasText = true;
                    bak.Text = Clipboard.GetText(TextDataFormat.UnicodeText);
                }
                else if (Clipboard.ContainsFileDropList())
                {
                    bak.HasFiles = true;
                    bak.Files = Clipboard.GetFileDropList();
                }
                else if (Clipboard.ContainsImage())
                {
                    bak.HasImage = true;
                    Image img = Clipboard.GetImage();
                    if (img != null) bak.Img = new Bitmap(img);
                }
                else
                {
                    bak.WasEmpty = true;
                }
            }
            catch
            {
                bak.WasEmpty = true;
            }
            return bak;
        }

        private static void RestoreClipboard(ClipboardBackup bak)
        {
            if (bak == null) return;
            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    if (bak.HasText)
                    {
                        Clipboard.SetText(bak.Text ?? "", TextDataFormat.UnicodeText);
                    }
                    else if (bak.HasFiles && bak.Files != null && bak.Files.Count > 0)
                    {
                        Clipboard.SetFileDropList(bak.Files);
                    }
                    else if (bak.HasImage && bak.Img != null)
                    {
                        Clipboard.SetImage(bak.Img);
                    }
                    else if (bak.WasEmpty)
                    {
                        Clipboard.Clear();
                    }
                    break;
                }
                catch
                {
                    Thread.Sleep(15);
                }
            }
            if (bak.Img != null)
            {
                try { bak.Img.Dispose(); } catch { }
                bak.Img = null;
            }
        }

        public void WriteTextToClipboardSafe(string text)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    Clipboard.SetText(text ?? "", TextDataFormat.UnicodeText);
                    return;
                }
                catch
                {
                    Thread.Sleep(15);
                }
            }
        }

        private static void SendCtrlC()
        {
            INPUT[] inputs = new INPUT[4];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].u.ki.wVk = VK_CONTROL;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].u.ki.wVk = VK_C;
            inputs[2].type = INPUT_KEYBOARD;
            inputs[2].u.ki.wVk = VK_C;
            inputs[2].u.ki.dwFlags = KEYEVENTF_KEYUP;
            inputs[3].type = INPUT_KEYBOARD;
            inputs[3].u.ki.wVk = VK_CONTROL;
            inputs[3].u.ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput(4, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        private string TryReadSelectionViaClipboard(out string capturedHtml)
        {
            capturedHtml = "";
            for (int wait = 0; wait < 10; wait++)
            {
                if (!AnyModifierOrMouseDown()) break;
                Thread.Sleep(20);
            }
            if (AnyModifierOrMouseDown()) return "";

            RECT fgRect;
            if (!IsForegroundAntigravity(out fgRect)) return "";

            ClipboardBackup backup = SnapshotClipboard();
            uint seqBefore = GetClipboardSequenceNumber();

            SendCtrlC();

            bool changed = false;
            for (int i = 0; i < 22; i++)
            {
                Thread.Sleep(15);
                if (GetClipboardSequenceNumber() != seqBefore)
                {
                    changed = true;
                    break;
                }
            }

            if (!changed)
            {
                if (backup.Img != null) { try { backup.Img.Dispose(); } catch { } }
                return "";
            }

            string captured = "";
            try
            {
                if (Clipboard.ContainsText(TextDataFormat.UnicodeText))
                {
                    captured = Clipboard.GetText(TextDataFormat.UnicodeText) ?? "";
                }
                else if (Clipboard.ContainsText())
                {
                    captured = Clipboard.GetText() ?? "";
                }
                if (Clipboard.ContainsText(TextDataFormat.Html))
                {
                    capturedHtml = Clipboard.GetText(TextDataFormat.Html) ?? "";
                }
            }
            catch { }

            RestoreClipboard(backup);
            return captured;
        }

        private static bool TryGetAntigravityWindow(out IntPtr hWnd, out RECT rect)
        {
            hWnd = IntPtr.Zero;
            rect = new RECT();
            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg != IntPtr.Zero)
                {
                    uint pid = 0;
                    GetWindowThreadProcessId(fg, out pid);
                    if (pid != 0)
                    {
                        using (Process p = Process.GetProcessById((int)pid))
                        {
                            string pn = p.ProcessName ?? "";
                            if (pn.IndexOf("antigravity", StringComparison.OrdinalIgnoreCase) >= 0 && GetWindowRect(fg, out rect))
                            {
                                hWnd = fg;
                                return true;
                            }
                        }
                    }
                }

                Process[] procs = Process.GetProcessesByName("Antigravity");
                foreach (Process p in procs)
                {
                    try
                    {
                        IntPtr mw = p.MainWindowHandle;
                        if (mw != IntPtr.Zero && IsWindowVisible(mw) && GetWindowRect(mw, out rect))
                        {
                            hWnd = mw;
                            return true;
                        }
                    }
                    finally
                    {
                        p.Dispose();
                    }
                }
            }
            catch { }
            return false;
        }

        private static void SendLeftClickAt(int x, int y)
        {
            SetCursorPos(x, y);
            Thread.Sleep(25);
            INPUT[] inputs = new INPUT[2];
            inputs[0].type = INPUT_MOUSE;
            inputs[0].u.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
            inputs[1].type = INPUT_MOUSE;
            inputs[1].u.mi.dwFlags = MOUSEEVENTF_LEFTUP;
            SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        private static void SendCtrlV()
        {
            INPUT[] inputs = new INPUT[4];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].u.ki.wVk = VK_CONTROL;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].u.ki.wVk = VK_V;
            inputs[2].type = INPUT_KEYBOARD;
            inputs[2].u.ki.wVk = VK_V;
            inputs[2].u.ki.dwFlags = KEYEVENTF_KEYUP;
            inputs[3].type = INPUT_KEYBOARD;
            inputs[3].u.ki.wVk = VK_CONTROL;
            inputs[3].u.ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput(4, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        private static bool TryFindChatComposerPoint(IntPtr agWnd, RECT agRect, out int cx, out int cy)
        {
            cx = 0;
            cy = 0;
            try
            {
                if (agWnd == IntPtr.Zero) return false;
                int w = Math.Max(200, agRect.Right - agRect.Left);
                int h = Math.Max(200, agRect.Bottom - agRect.Top);
                AutomationElement root = AutomationElement.FromHandle(agWnd);
                if (root == null) return false;

                Condition cond = new OrCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)
                );
                AutomationElementCollection els = root.FindAll(TreeScope.Descendants, cond);
                if (els == null || els.Count == 0) return false;

                double bestScore = double.NegativeInfinity;
                int bestX = 0;
                int bestY = 0;

                for (int i = 0; i < els.Count && i < 250; i++)
                {
                    AutomationElement el = els[i];
                    if (el == null) continue;
                    try
                    {
                        AutomationElement.AutomationElementInformation cur = el.Current;
                        if (cur.IsOffscreen || !cur.IsKeyboardFocusable) continue;
                        System.Windows.Rect b = cur.BoundingRectangle;
                        if (b.IsEmpty || double.IsNaN(b.Width) || double.IsNaN(b.Height)) continue;
                        if (b.Width < 140 || b.Height < 18 || b.Height > 360) continue;

                        double centerX = b.Left + b.Width / 2.0;
                        double centerY = b.Top + b.Height / 2.0;
                        double rx = (centerX - agRect.Left) / (double)w;
                        double ry = (centerY - agRect.Top) / (double)h;
                        if (rx < 0.12 || rx > 0.72 || ry < 0.55 || ry > 0.98) continue;

                        string meta = ((cur.Name ?? "") + " " + (cur.HelpText ?? "")).ToLowerInvariant();
                        double score = ry * 100.0;
                        if (cur.ControlType == ControlType.Edit) score += 25.0;
                        if (meta.Contains("ask") || meta.Contains("message") || meta.Contains("prompt") || meta.Contains("chat") || meta.Contains("reply") || meta.Contains("输入") || meta.Contains("提问") || meta.Contains("对话"))
                        {
                            score += 45.0;
                        }
                        if (meta.Contains("search") || meta.Contains("filter") || meta.Contains("find") || meta.Contains("搜索") || meta.Contains("筛选"))
                        {
                            score -= 80.0;
                        }
                        if (score > bestScore)
                        {
                            bestScore = score;
                            bestX = (int)Math.Round(centerX);
                            bestY = (int)Math.Round(centerY);
                        }
                    }
                    catch { }
                }

                if (bestScore > 0 && bestX != 0 && bestY != 0)
                {
                    cx = bestX;
                    cy = bestY;
                    return true;
                }
            }
            catch { }
            return false;
        }

        private void StartPasteToChatWorker(string text, bool preserveClipboard, double anchorRx, double anchorRy, bool calibrated)
        {
            Thread worker = new Thread(delegate()
            {
                bool ok = false;
                string method = "none";
                try
                {
                    if (!preserveClipboard && !string.IsNullOrEmpty(text))
                    {
                        WriteTextToClipboardSafe(text);
                    }
                    for (int wait = 0; wait < 12; wait++)
                    {
                        if (!AnyModifierOrMouseDown()) break;
                        Thread.Sleep(20);
                    }
                    IntPtr agWnd;
                    RECT agRect;
                    if (TryGetAntigravityWindow(out agWnd, out agRect))
                    {
                        int tx = 0;
                        int ty = 0;
                        if (TryFindChatComposerPoint(agWnd, agRect, out tx, out ty))
                        {
                            method = "uia";
                        }
                        else
                        {
                            int w = Math.Max(200, agRect.Right - agRect.Left);
                            int h = Math.Max(200, agRect.Bottom - agRect.Top);
                            double rx = Math.Min(0.98, Math.Max(0.02, anchorRx));
                            double ry = Math.Min(0.98, Math.Max(0.05, anchorRy));
                            tx = agRect.Left + (int)Math.Round(w * rx);
                            ty = agRect.Top + (int)Math.Round(h * ry);
                            method = calibrated ? "calibrated" : "default";
                        }

                        POINT prevCursor;
                        bool hasPrevCursor = GetCursorPos(out prevCursor);
                        _suppressUntilTick = unchecked(Environment.TickCount + 850);

                        if (GetForegroundWindow() != agWnd)
                        {
                            SetForegroundWindow(agWnd);
                            Thread.Sleep(45);
                        }
                        SendLeftClickAt(tx, ty);
                        Thread.Sleep(70);
                        SendCtrlV();
                        Thread.Sleep(45);
                        if (hasPrevCursor)
                        {
                            SetCursorPos(prevCursor.x, prevCursor.y);
                        }
                        ok = true;
                    }
                }
                catch { }
                Dictionary<string, object> doneMsg = new Dictionary<string, object>();
                doneMsg["type"] = "paste_done";
                doneMsg["ok"] = ok;
                doneMsg["method"] = method;
                EmitJson(doneMsg);
            });
            worker.IsBackground = true;
            worker.SetApartmentState(ApartmentState.STA);
            worker.Start();
        }
    }
}
'@

$hostObj = New-Object WorkspaceFilesPopover.PopoverHost
$hostObj.Run([bool]$SmokeTest)
