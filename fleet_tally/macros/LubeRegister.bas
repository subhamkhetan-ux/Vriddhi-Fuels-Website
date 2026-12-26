Attribute VB_Name = "LubeRegister"
Option Explicit
'==============================================================================
' Lube register macros (Excel for Windows and Mac)
'
' Install once:  save the workbook as .xlsm, press Alt+F11 (Mac: Tools > Macro >
' Visual Basic Editor), File > Import File... > this file, close the editor, then run
' the macro "Setup" (Alt+F8 / Tools > Macro > Macros). Setup puts the buttons on the
' Control sheet.
'
' Everything that does work is a Function that takes a file path and returns a
' text summary; the Subs without parameters (the ones the buttons call) only ask
' for a file or a confirmation and show that summary.
'==============================================================================

Private Const SALES_FIRST As Long = 5
Private Const SALES_LAST As Long = 1004
Private Const LINE_FIRST As Long = 3
Private Const LINE_LAST As Long = 252
Private Const TITLE As String = "Lube register"

Private hostWb As Workbook

Private Function Host() As Workbook
    ' This workbook, remembered the first time it is asked for - so it stays the register
    ' even after another file (Tally's export) has been opened and closed.
    If hostWb Is Nothing Then Set hostWb = ThisWorkbook
    Set Host = hostWb
End Function

'------------------------------------------------------------------ small helpers

Private Function Norm(ByVal s As String) As String
    ' Names are compared ignoring case and spacing, the way Tally treats them.
    s = Replace(s, Chr(160), " ")
    Do While InStr(s, "  ") > 0
        s = Replace(s, "  ", " ")
    Loop
    Norm = LCase$(Trim$(s))
End Function

Private Function Unesc(ByVal s As String) As String
    s = Replace(s, "&lt;", "<")
    s = Replace(s, "&gt;", ">")
    s = Replace(s, "&quot;", Chr(34))
    s = Replace(s, "&apos;", "'")
    Unesc = Replace(s, "&amp;", "&")
End Function

Private Function TagVal(ByVal blk As String, ByVal tg As String) As String
    Dim p As Long, q As Long
    p = InStr(1, blk, "<" & tg & ">")
    If p = 0 Then Exit Function
    p = p + Len(tg) + 2
    q = InStr(p, blk, "</" & tg & ">")
    If q = 0 Then Exit Function
    TagVal = Mid$(blk, p, q - p)
End Function

Private Function RateOf(ByVal blk As String, ByVal head As String) As Double
    ' The GST rate of one duty head (CGST, SGST/UTGST, IGST) in a stock item's XML.
    Dim p As Long, e As Long, q As Long
    p = InStr(1, blk, "<GSTRATEDUTYHEAD>" & head & "</GSTRATEDUTYHEAD>")
    If p = 0 Then Exit Function
    e = InStr(p, blk, "</RATEDETAILS.LIST>")
    q = InStr(p, blk, "<GSTRATE>")
    If q = 0 Or (e > 0 And q > e) Then Exit Function
    RateOf = Val(Mid$(blk, q + 9, 12))
End Function

Private Function ReadWholeFile(ByVal path As String) As String
    ' Tally writes XML as UTF-16 (byte-order mark FF FE); plain UTF-8 also works.
    Dim f As Integer, b() As Byte, s As String
    f = FreeFile
    Open path For Binary Access Read As #f
    If LOF(f) < 2 Then
        Close #f
        Exit Function
    End If
    ReDim b(0 To LOF(f) - 1)
    Get #f, , b
    Close #f
    If b(0) = &HFF And b(1) = &HFE Then
        s = b
        ReadWholeFile = Mid$(s, 2)
    Else
        ReadWholeFile = StrConv(b, vbUnicode)
    End If
End Function

Private Function LastRow(ByVal ws As Worksheet, ByVal c As Long) As Long
    ' Last used row of a column (for the tables here, which have no gaps). End(xlUp) is
    ' trusted, then checked by walking down, so a stale answer cannot cause an overwrite.
    Dim r As Long
    r = ws.Cells(ws.Rows.Count, c).End(xlUp).Row
    Do While Len(CStr(ws.Cells(r + 1, c).Value)) > 0
        r = r + 1
    Loop
    LastRow = r
End Function

Private Function ProductRow(ByVal nm As String) As Long
    ' Row of a product on the Products sheet (0 = not there).
    Dim ws As Worksheet, r As Long, n As String
    Set ws = Host().Worksheets("Products")
    n = Norm(nm)
    For r = 2 To LastRow(ws, 1)
        If Norm(CStr(ws.Cells(r, 1).Value)) = n Then
            ProductRow = r
            Exit Function
        End If
    Next r
End Function

Private Function LineMappedTo(ByVal nm As String) As Boolean
    Dim ws As Worksheet, r As Long, n As String
    Set ws = Host().Worksheets("Stock")
    n = Norm(nm)
    For r = LINE_FIRST To LINE_LAST
        If Norm(CStr(ws.Cells(r, 4).Value)) = n Then
            LineMappedTo = True
            Exit Function
        End If
    Next r
End Function

Private Function AddLine(ByVal prod As String, ByVal pack As String, ByVal tally As String) As Boolean
    ' A new register line (Stock sheet) in the first free row; False when the sheet is full.
    Dim ws As Worksheet, r As Long
    Set ws = Host().Worksheets("Stock")
    For r = LINE_FIRST To LINE_LAST
        If Len(Trim$(CStr(ws.Cells(r, 2).Value))) = 0 Then
            ws.Cells(r, 2).Value = prod
            If Len(pack) > 0 Then ws.Cells(r, 3).Value = pack
            ws.Cells(r, 4).Value = tally
            ws.Cells(r, 8).Value = 0
            AddLine = True
            Exit Function
        End If
    Next r
End Function

Private Function Cfg(ByVal nm As String, ByVal dflt As String) As String
    On Error Resume Next
    Cfg = Trim$(CStr(Host().Names(nm).RefersToRange.Value))
    On Error GoTo 0
    If Len(Cfg) = 0 Then Cfg = dflt
End Function

Private Sub Stamp(ByVal addr As String)
    On Error Resume Next
    Host().Worksheets("Control").Range(addr).Value = Now
    On Error GoTo 0
End Sub

'------------------------------------------------------------ products from Tally

Private Function UpsertProduct(ByVal nm As String, ByVal unit As String, ByVal hsn As String, _
                               ByVal gst As Double, ByRef nNew As Long, ByRef nChanged As Long) As Boolean
    ' Adds the product, or brings an existing one's unit / HSN / GST up to date.
    ' Returns True when the product was new.
    Dim ws As Worksheet, r As Long, ch As Boolean
    Set ws = Host().Worksheets("Products")
    r = ProductRow(nm)
    If r = 0 Then
        r = LastRow(ws, 1) + 1
        ws.Cells(r, 1).Value = nm
        ws.Cells(r, 2).Value = unit
        ws.Cells(r, 3).NumberFormat = "@"
        ws.Cells(r, 3).Value = hsn
        ws.Cells(r, 4).Value = gst
        ws.Cells(r, 6).NumberFormat = "dd-mm-yyyy"
        ws.Cells(r, 7).Value = "In Tally master"
        nNew = nNew + 1
        UpsertProduct = True
        Exit Function
    End If
    If Len(unit) > 0 And CStr(ws.Cells(r, 2).Value) <> unit Then ws.Cells(r, 2).Value = unit: ch = True
    If Len(hsn) > 0 And CStr(ws.Cells(r, 3).Value) <> hsn Then
        ws.Cells(r, 3).NumberFormat = "@"
        ws.Cells(r, 3).Value = hsn
        ch = True
    End If
    If gst > 0 And Val(CStr(ws.Cells(r, 4).Value)) <> gst Then ws.Cells(r, 4).Value = gst: ch = True
    ws.Cells(r, 7).Value = "In Tally master"
    If ch Then nChanged = nChanged + 1
End Function

Private Function ApplyItems(ByVal items As Collection, ByVal sourceName As String) As String
    ' Merges a list of Array(name, unit, hsn, gst) into Products, then gives every new
    ' product a register line (when the Control setting says so).
    Dim it As Variant, nNew As Long, nCh As Long, nLines As Long, nFull As Long
    Dim seen As New Collection, r As Long, ws As Worksheet, missing As Long, wasNew As Boolean
    Dim newNames As New Collection, nm As Variant, hit As Boolean
    If items.Count = 0 Then
        ApplyItems = "No lubricant stock items found in " & sourceName & ". Check the group name on the Control sheet (now '" & _
                     Cfg("cfgGroup", "Lubricant") & "') and that the file is a Tally master export of stock items."
        Exit Function
    End If
    For Each it In items
        wasNew = UpsertProduct(CStr(it(0)), CStr(it(1)), CStr(it(2)), CDbl(it(3)), nNew, nCh)
        On Error Resume Next
        seen.Add 1, Norm(CStr(it(0)))
        On Error GoTo 0
        If wasNew Then newNames.Add CStr(it(0))
    Next it
    ' Products that were in the sheet but are not in this master any more
    Set ws = Host().Worksheets("Products")
    For r = 2 To LastRow(ws, 1)
        hit = False
        On Error Resume Next
        hit = (seen(Norm(CStr(ws.Cells(r, 1).Value))) = 1)
        On Error GoTo 0
        If Not hit Then
            ws.Cells(r, 7).Value = "Not in last master import - check"
            missing = missing + 1
        End If
    Next r
    If LCase$(Cfg("cfgAutoAdd", "Yes")) = "yes" Then
        For Each nm In newNames
            If Not LineMappedTo(CStr(nm)) Then
                If AddLine(CStr(nm), "", CStr(nm)) Then nLines = nLines + 1 Else nFull = nFull + 1
            End If
        Next nm
    End If
    Stamp "C18"
    ApplyItems = "Read " & items.Count & " stock items from " & sourceName & "." & vbCrLf & _
                 nNew & " new product(s), " & nCh & " updated (unit / HSN / GST)." & vbCrLf & _
                 nLines & " register line(s) added to Stock." & _
                 IIf(nFull > 0, vbCrLf & nFull & " could NOT be added - the Stock sheet is full.", "") & _
                 IIf(missing > 0, vbCrLf & missing & " product(s) in the sheet are not in this file (marked on Products).", "")
End Function

Public Function ImportMasterFile(ByVal path As String) As String
    ' Tally master export: XML (the usual one) or Excel.
    Dim items As New Collection
    Dim ext As String
    ext = LCase$(Mid$(path, InStrRev(path, ".") + 1))
    If ext = "xml" Then
        Set items = ParseMasterText(ReadWholeFile(path), Cfg("cfgGroup", "Lubricant"))
    ElseIf ext = "xls" Or ext = "xlsx" Or ext = "xlsm" Or ext = "csv" Then
        Set items = ParseMasterExcel(path, Cfg("cfgGroup", "Lubricant"))
    Else
        ImportMasterFile = "Choose Tally's master as XML or Excel."
        Exit Function
    End If
    ImportMasterFile = ApplyItems(items, Mid$(path, InStrRev(path, Application.PathSeparator) + 1))
End Function

Public Function ParseMasterText(ByVal s As String, ByVal grp As String) As Collection
    Dim res As New Collection, p As Long, e As Long, q As Long, blk As String
    Dim nm As String, unit As String, gst As Double, cg As Double, sg As Double
    p = InStr(1, s, "<STOCKITEM NAME=" & Chr(34))
    Do While p > 0
        e = InStr(p, s, "</STOCKITEM>")
        If e = 0 Then Exit Do
        blk = Mid$(s, p, e - p)
        If InStr(1, blk, "<PARENT>" & grp & "</PARENT>", vbTextCompare) > 0 Then
            q = InStr(18, blk, Chr(34))
            nm = Trim$(Unesc(Mid$(blk, 18, q - 18)))
            unit = Trim$(TagVal(blk, "BASEUNITS"))
            If Len(unit) = 0 Then unit = "pcs"
            cg = RateOf(blk, "CGST")
            sg = RateOf(blk, "SGST/UTGST")
            gst = cg + sg
            If gst = 0 Then gst = RateOf(blk, "IGST")
            If Len(nm) > 0 Then res.Add Array(nm, unit, Trim$(TagVal(blk, "HSNCODE")), gst)
        End If
        p = InStr(e, s, "<STOCKITEM NAME=" & Chr(34))
    Loop
    Set ParseMasterText = res
End Function

Private Function HeaderCol(ByVal ws As Worksheet, ByVal hr As Long, ByVal pat As String) As Long
    ' First column of header row hr whose text contains one of the |-separated words.
    Dim c As Long, t As String, w As Variant
    For c = 1 To 30
        t = LCase$(CStr(ws.Cells(hr, c).Value))
        If Len(t) > 0 Then
            For Each w In Split(pat, "|")
                If InStr(t, w) > 0 Then
                    HeaderCol = c
                    Exit Function
                End If
            Next w
        End If
    Next c
End Function

Public Function ParseMasterExcel(ByVal path As String, ByVal grp As String) As Collection
    ' A stock-item list exported from Tally to Excel: finds the header row, then reads
    ' Name / Under (group) / Units / HSN / GST rate. With no "Under" column every row counts.
    Dim res As New Collection, wb As Workbook, ws As Worksheet, hr As Long, r As Long
    Dim cN As Long, cG As Long, cU As Long, cH As Long, cT As Long, lr As Long
    Dim nm As String, gst As Double, s As String, un As String, hs As String, inGroup As Boolean
    Set wb = Workbooks.Open(path, ReadOnly:=True)
    Set ws = wb.Worksheets(1)
    ' the header row names the item column AND at least one more column (a title row does not)
    For hr = 1 To 30
        cN = HeaderCol(ws, hr, "name|particulars|stock item")
        If cN > 0 Then
            If HeaderCol(ws, hr, "under|parent|stock group|unit|hsn|gst|tax") > 0 Then Exit For
        End If
        cN = 0
    Next hr
    If cN = 0 Then
        wb.Close SaveChanges:=False
        Set ParseMasterExcel = res
        Exit Function
    End If
    cG = HeaderCol(ws, hr, "under|parent|stock group")
    cU = HeaderCol(ws, hr, "unit")
    cH = HeaderCol(ws, hr, "hsn")
    cT = HeaderCol(ws, hr, "gst|tax rate|rate of tax|igst")
    lr = ws.UsedRange.Row + ws.UsedRange.Rows.Count
    For r = hr + 1 To lr
        nm = Trim$(CStr(ws.Cells(r, cN).Value))
        If Len(nm) > 0 Then
            inGroup = True
            If cG > 0 Then inGroup = (Norm(CStr(ws.Cells(r, cG).Value)) = Norm(grp))
            If inGroup Then
                gst = 0
                If cT > 0 Then
                    s = CStr(ws.Cells(r, cT).Value)
                    s = Replace(s, "%", "")
                    gst = Val(s)
                End If
                un = "pcs": hs = ""
                If cU > 0 Then If Len(Trim$(CStr(ws.Cells(r, cU).Value))) > 0 Then un = Trim$(CStr(ws.Cells(r, cU).Value))
                If cH > 0 Then hs = Trim$(CStr(ws.Cells(r, cH).Value))
                res.Add Array(nm, un, hs, gst)
            End If
        End If
    Next r
    wb.Close SaveChanges:=False
    Set ParseMasterExcel = res
End Function

'------------------------------------------------------------ stock from Tally

Public Function ImportStockFile(ByVal path As String, ByVal asAt As Double) As String
    ' Tally's Stock Summary export (XML or Excel): the closing quantity of every item
    ' that is on the Products sheet goes into 'Tally stock'.
    Dim ws As Worksheet, idx As New Collection, r As Long, ext As String
    Dim found As Long, nUnknown As Long, unknown As String, nm As String, qty As Double, ok As Boolean
    Set ws = Host().Worksheets("Products")
    For r = 2 To LastRow(ws, 1)
        On Error Resume Next
        idx.Add r, Norm(CStr(ws.Cells(r, 1).Value))
        On Error GoTo 0
    Next r
    ext = LCase$(Mid$(path, InStrRev(path, ".") + 1))
    Dim pairs As Collection
    If ext = "xml" Then
        Set pairs = ParseStockText(ReadWholeFile(path))
    Else
        Set pairs = ParseStockExcel(path, idx)
    End If
    Dim p As Variant, row As Long
    For Each p In pairs
        nm = Norm(CStr(p(0)))
        row = 0
        On Error Resume Next
        row = idx(nm)
        On Error GoTo 0
        If row > 0 Then
            ws.Cells(row, 5).Value = p(1)
            ws.Cells(row, 6).NumberFormat = "dd-mm-yyyy"
            ws.Cells(row, 6).Value = asAt
            found = found + 1
        Else
            nUnknown = nUnknown + 1
            If nUnknown <= 8 Then unknown = unknown & vbCrLf & "   " & CStr(p(0))
        End If
    Next p
    Stamp "C19"
    If pairs.Count = 0 Then
        ImportStockFile = "No stock quantities found in the file. Export Tally's Stock Summary (with the closing quantity) as XML or Excel."
        Exit Function
    End If
    ImportStockFile = "Tally stock filled in for " & found & " product(s) as at " & Format$(asAt, "dd-mm-yyyy") & "." & _
        IIf(nUnknown > 0, vbCrLf & nUnknown & " item(s) in the file are not on the Products sheet" & _
            IIf(nUnknown > 8, " (first 8):", ":") & unknown, "")
End Function

Private Function QtyOf(ByVal t As String, ByRef q As Double) As Boolean
    ' " 23 pcs", "1,250.500 LTR", "(-)2 pcs" -> q = the number, True; False when there is none.
    t = Trim$(Replace(Replace(t, "(-)", "-"), ",", ""))
    If Len(t) = 0 Then Exit Function
    Select Case Left$(t, 1)
        Case "0" To "9", "-", "."
            q = Val(t)
            QtyOf = True
    End Select
End Function

Public Function ParseStockText(ByVal s As String) As Collection
    ' Tally report XML: <DSPDISPNAME>item</DSPDISPNAME> ... <DSPCLQTY> 23 pcs</DSPCLQTY>
    Dim res As New Collection, p As Long, nx As Long, q As Long, e As Long, nm As String, qd As Double
    p = InStr(1, s, "<DSPDISPNAME>")
    Do While p > 0
        e = InStr(p, s, "</DSPDISPNAME>")
        If e = 0 Then Exit Do
        nm = Unesc(Trim$(Mid$(s, p + 13, e - p - 13)))
        nx = InStr(e, s, "<DSPDISPNAME>")
        q = InStr(e, s, "<DSPCLQTY>")
        If q > 0 And (nx = 0 Or q < nx) Then
            If QtyOf(TagVal(Mid$(s, q, 80), "DSPCLQTY"), qd) Then res.Add Array(nm, qd)
        End If
        p = nx
    Loop
    Set ParseStockText = res
End Function

Public Function ParseStockExcel(ByVal path As String, ByVal idx As Collection) As Collection
    ' Excel export: a row whose first cells hold an item's name, then its quantity to the right.
    Dim res As New Collection, wb As Workbook, ws As Worksheet, r As Long, c As Long, k As Long, lr As Long
    Dim nm As String, hit As Long, qd As Double, got As Boolean, v As Variant
    Set wb = Workbooks.Open(path, ReadOnly:=True)
    Set ws = wb.Worksheets(1)
    lr = ws.UsedRange.Rows.Count + ws.UsedRange.Row
    For r = 1 To lr
        For c = 1 To 3
            nm = Norm(CStr(ws.Cells(r, c).Value))
            hit = 0
            If Len(nm) > 0 Then
                On Error Resume Next
                hit = idx(nm)
                On Error GoTo 0
            End If
            If hit > 0 Then
                got = False
                For k = c + 1 To c + 8
                    v = ws.Cells(r, k).Value
                    If VarType(v) = vbString Then
                        got = QtyOf(CStr(v), qd)
                    ElseIf IsNumeric(v) And Not IsEmpty(v) Then
                        qd = CDbl(v)
                        got = True
                    End If
                    If got Then Exit For
                Next k
                If got Then res.Add Array(CStr(ws.Cells(r, c).Value), qd)
                Exit For
            End If
        Next c
    Next r
    wb.Close SaveChanges:=False
    Set ParseStockExcel = res
End Function

'---------------------------------------------------------------- products by hand

Public Function AddProductCore(ByVal nm As String, ByVal unit As String, ByVal hsn As String, ByVal gst As Double) As String
    Dim nNew As Long, nCh As Long, wasNew As Boolean, added As Boolean
    nm = Trim$(nm)
    If Len(nm) = 0 Then
        AddProductCore = "No name given."
        Exit Function
    End If
    If Len(unit) = 0 Then unit = "pcs"
    wasNew = UpsertProduct(nm, unit, hsn, gst, nNew, nCh)
    Host().Worksheets("Products").Cells(ProductRow(nm), 7).Value = "Added by hand"
    If Not LineMappedTo(nm) Then added = AddLine(nm, "", nm)
    AddProductCore = IIf(wasNew, "Added '", "Updated '") & nm & "' (" & unit & ", HSN " & hsn & ", GST " & gst & "%)." & _
        IIf(added, " A register line was added on Stock.", IIf(LineMappedTo(nm), "", " The Stock sheet is full - no line added.")) & _
        vbCrLf & "Remember to create the same item in Tally with the same name."
End Function

Public Function AddMissingProductsCore() As String
    Dim ws As Worksheet, r As Long, n As Long, full As Long, nm As String
    Set ws = Host().Worksheets("Products")
    For r = 2 To LastRow(ws, 1)
        nm = Trim$(CStr(ws.Cells(r, 1).Value))
        If Len(nm) > 0 Then
            If Not LineMappedTo(nm) Then
                If AddLine(nm, "", nm) Then n = n + 1 Else full = full + 1
            End If
        End If
    Next r
    AddMissingProductsCore = n & " register line(s) added." & IIf(full > 0, " " & full & " could not be added - the Stock sheet is full.", "")
End Function

Public Function UseTallyStockCore() As String
    Dim ws As Worksheet, r As Long, n As Long
    Set ws = Host().Worksheets("Stock")
    For r = LINE_FIRST To LINE_LAST
        If Len(CStr(ws.Cells(r, 2).Value)) > 0 Then
            If Len(CStr(ws.Cells(r, 12).Value)) > 0 And VarType(ws.Cells(r, 12).Value) <> vbString Then
                ws.Cells(r, 8).Value = ws.Cells(r, 12).Value
                n = n + 1
            End If
        End If
    Next r
    UseTallyStockCore = "Opening stock set from Tally's stock on " & n & " line(s)."
End Function

'----------------------------------------------------------------------- bills

Public Function CheckSalesCore(ByRef firstBad As Long) As String
    ' Counts the rows the Check column complains about.
    Dim ws As Worksheet, r As Long, bad As Long, paise As Long, t As String
    Set ws = Host().Worksheets("Sales")
    firstBad = 0
    For r = SALES_FIRST To SALES_LAST
        t = CStr(ws.Cells(r, 17).Value)
        If Len(t) > 0 Then
            If Left$(t, 5) = "paise" Then
                paise = paise + 1
            Else
                bad = bad + 1
                If firstBad = 0 Then firstBad = r
            End If
        End If
    Next r
    ' (not IIf: it evaluates both branches, and row 0 is not a row)
    t = bad & " row(s) have a problem"
    If bad > 0 Then t = t & " (first: row " & firstBad & " - " & CStr(ws.Cells(firstBad, 17).Value) & ")"
    If paise > 0 Then
        t = t & "; " & paise & " have paise in the amount (the bill is rounded to the rupee)."
    Else
        t = t & "."
    End If
    CheckSalesCore = t
End Function

Public Function MarkImportedCore() As Long
    ' Yes against every pending bill that has no problem.
    Dim ws As Worksheet, r As Long, n As Long, t As String
    Set ws = Host().Worksheets("Sales")
    For r = SALES_FIRST To SALES_LAST
        If Len(CStr(ws.Cells(r, 2).Value)) > 0 And CStr(ws.Cells(r, 6).Value) <> "Yes" Then
            t = CStr(ws.Cells(r, 17).Value)
            If Len(t) = 0 Or Left$(t, 5) = "paise" Then
                ws.Cells(r, 6).Value = "Yes"
                n = n + 1
            End If
        End If
    Next r
    MarkImportedCore = n
End Function

Public Sub SortSalesCore()
    Dim ws As Worksheet
    Set ws = Host().Worksheets("Sales")
    ws.Range(ws.Cells(SALES_FIRST, 1), ws.Cells(SALES_LAST, 6)).Sort Key1:=ws.Cells(SALES_FIRST, 1), Order1:=xlAscending, Header:=xlNo
End Sub

'-------------------------------------------------------------------- new month

Public Function NewMonthCore(ByVal useTally As Boolean, ByVal doBackup As Boolean) As String
    Dim wsS As Worksheet, wsT As Worksheet, wsH As Worksheet, wsA As Worksheet
    Dim month0 As Date, r As Long, n As Long, h As Long, a As Long, k As Long
    Dim closing(LINE_FIRST To LINE_LAST) As Variant, tallyQ(LINE_FIRST To LINE_LAST) As Variant, bak As String
    Set wsS = Host().Worksheets("Sales")
    Set wsT = Host().Worksheets("Stock")
    Set wsH = Host().Worksheets("History")
    month0 = CDate(wsS.Range("B2").Value)
    If doBackup Then
        On Error Resume Next
        bak = Host().Path & Application.PathSeparator & "backup " & Format$(month0, "yyyy-mm") & " " & Host().Name
        Host().SaveCopyAs bak
        If Err.Number <> 0 Then bak = "(backup could not be saved)"
        Err.Clear
        On Error GoTo 0
    End If
    ' 1. the month's stock lines -> History (values), and remember the closing stock
    h = LastRow(wsH, 2)
    If h < 1 Then h = 1
    For r = LINE_FIRST To LINE_LAST
        If Len(CStr(wsT.Cells(r, 2).Value)) > 0 Then
            h = h + 1
            wsH.Cells(h, 1).NumberFormat = "mmm yyyy"
            wsH.Cells(h, 1).Value = month0
            wsH.Cells(h, 2).Value = wsT.Cells(r, 2).Value
            wsH.Cells(h, 3).Value = wsT.Cells(r, 3).Value
            wsH.Cells(h, 4).Value = wsT.Cells(r, 4).Value
            wsH.Cells(h, 5).Value = wsT.Cells(r, 8).Value
            wsH.Cells(h, 6).Value = wsT.Cells(r, 9).Value
            wsH.Cells(h, 7).Value = wsT.Cells(r, 10).Value
            wsH.Cells(h, 8).Value = wsT.Cells(r, 11).Value
            wsH.Cells(h, 9).Value = wsT.Cells(r, 12).Value
            closing(r) = wsT.Cells(r, 11).Value
            tallyQ(r) = wsT.Cells(r, 12).Value
            n = n + 1
        End If
    Next r
    ' 2. bills already in Tally -> "Sales History" (values), then removed from Sales
    On Error Resume Next
    Set wsA = Host().Worksheets("Sales History")
    On Error GoTo 0
    If wsA Is Nothing Then
        Set wsA = Host().Worksheets.Add(After:=wsH)
        wsA.Name = "Sales History"
        wsA.Range("A1:F1").Value = Array("Date", "Product (Tally name)", "Qty", "Amount", "Remarks", "In Tally?")
        wsA.Range("A1:F1").Font.Bold = True
    End If
    a = LastRow(wsA, 1)
    For r = SALES_FIRST To SALES_LAST
        If CStr(wsS.Cells(r, 6).Value) = "Yes" And Len(CStr(wsS.Cells(r, 2).Value)) > 0 Then
            a = a + 1
            wsA.Range(wsA.Cells(a, 1), wsA.Cells(a, 6)).Value = wsS.Range(wsS.Cells(r, 1), wsS.Cells(r, 6)).Value
            wsA.Cells(a, 1).NumberFormat = "dd-mm-yyyy"
            wsS.Range(wsS.Cells(r, 1), wsS.Cells(r, 6)).ClearContents
            k = k + 1
        End If
    Next r
    SortSalesCore
    ' 3. next month: opening = closing (or Tally's stock), nothing received yet
    For r = LINE_FIRST To LINE_LAST
        If Len(CStr(wsT.Cells(r, 2).Value)) > 0 Then
            If useTally And Len(CStr(tallyQ(r))) > 0 And VarType(tallyQ(r)) <> vbString Then
                wsT.Cells(r, 8).Value = tallyQ(r)
            Else
                wsT.Cells(r, 8).Value = closing(r)
            End If
            wsT.Cells(r, 9).ClearContents
        End If
    Next r
    wsS.Range("B2").Value = DateSerial(Year(month0), Month(month0) + 1, 1)
    NewMonthCore = Format$(month0, "mmmm yyyy") & " closed: " & n & " stock line(s) saved on History, " & k & " imported bill(s) moved to Sales History." & _
        vbCrLf & "Now " & Format$(wsS.Range("B2").Value, "mmmm yyyy") & ". Opening stock = " & IIf(useTally, "Tally's stock where known, else last month's closing.", "last month's closing stock.") & _
        IIf(Len(bak) > 0, vbCrLf & "Backup: " & bak, "")
End Function

'----------------------------------------------------- what the buttons call (UI)

Private Function PickFile(ByVal prompt As String) As String
    Dim v As Variant
    #If Mac Then
        v = Application.GetOpenFilename(, , prompt)
    #Else
        v = Application.GetOpenFilename("Tally files (*.xml;*.xls;*.xlsx),*.xml;*.xls;*.xlsx", , prompt)
    #End If
    If VarType(v) = vbBoolean Then PickFile = "" Else PickFile = CStr(v)
End Function

Private Sub Busy(ByVal on_ As Boolean)
    Application.ScreenUpdating = Not on_
    Application.Calculation = IIf(on_, xlCalculationManual, xlCalculationAutomatic)
End Sub

Public Sub ImportTallyMaster()
    Dim f As String, msg As String
    f = PickFile("Choose Tally's master export (stock items) - XML or Excel")
    If Len(f) = 0 Then Exit Sub
    On Error GoTo Fail
    Busy True
    msg = ImportMasterFile(f)
    Busy False
    MsgBox msg, vbInformation, TITLE
    Exit Sub
Fail:
    Busy False
    MsgBox "Could not read that file: " & Err.Description, vbExclamation, TITLE
End Sub

Public Sub ImportTallyStock()
    Dim f As String, d As String, msg As String
    f = PickFile("Choose Tally's Stock Summary export - XML or Excel")
    If Len(f) = 0 Then Exit Sub
    d = InputBox("The stock in the file is as at which date?", TITLE, Format$(Date, "dd-mm-yyyy"))
    If Len(d) = 0 Then Exit Sub
    If Not IsDate(d) Then
        MsgBox "That is not a date.", vbExclamation, TITLE
        Exit Sub
    End If
    On Error GoTo Fail
    Busy True
    msg = ImportStockFile(f, CDbl(CDate(d)))
    Busy False
    MsgBox msg, vbInformation, TITLE
    Exit Sub
Fail:
    Busy False
    MsgBox "Could not read that file: " & Err.Description, vbExclamation, TITLE
End Sub

Public Sub AddProduct()
    Dim nm As String, un As String, hs As String, g As String
    nm = InputBox("Product name - exactly as it is (or will be) in Tally:", TITLE)
    If Len(Trim$(nm)) = 0 Then Exit Sub
    un = InputBox("Unit (pcs or LTR):", TITLE, "pcs")
    hs = InputBox("HSN code:", TITLE, "271019")
    g = InputBox("GST % (CGST + SGST):", TITLE, "18")
    If Not IsNumeric(g) Then
        MsgBox "GST must be a number.", vbExclamation, TITLE
        Exit Sub
    End If
    MsgBox AddProductCore(nm, un, hs, Val(g)), vbInformation, TITLE
End Sub

Public Sub AddMissingProducts()
    MsgBox AddMissingProductsCore(), vbInformation, TITLE
End Sub

Public Sub UseTallyStockAsOpening()
    If MsgBox("Replace the Opening Stock of every line that has a Tally stock with Tally's figure?", vbYesNo + vbQuestion, TITLE) = vbYes Then
        MsgBox UseTallyStockCore(), vbInformation, TITLE
    End If
End Sub

Public Sub CheckSales()
    Dim fb As Long, msg As String
    msg = CheckSalesCore(fb)
    If fb > 0 Then
        Host().Worksheets("Sales").Activate
        Host().Worksheets("Sales").Cells(fb, 2).Select
    End If
    MsgBox msg, IIf(fb > 0, vbExclamation, vbInformation), TITLE
End Sub

Public Sub MarkBillsImported()
    Dim n As Long
    n = Application.WorksheetFunction.CountIfs(Host().Worksheets("Sales").Range("B" & SALES_FIRST & ":B" & SALES_LAST), "<>", _
        Host().Worksheets("Sales").Range("F" & SALES_FIRST & ":F" & SALES_LAST), "<>Yes")
    If n = 0 Then
        MsgBox "There are no bills waiting to be imported.", vbInformation, TITLE
    ElseIf MsgBox("You have imported the " & n & " pending bill(s) into Tally. Put Yes against them?", vbYesNo + vbQuestion, TITLE) = vbYes Then
        MsgBox MarkImportedCore() & " bill(s) marked as imported.", vbInformation, TITLE
    End If
End Sub

Public Sub SortSales()
    SortSalesCore
End Sub

Public Sub NewMonth()
    Dim ut As Boolean
    If MsgBox("Close the month? This archives it on History, moves the imported bills to Sales History and starts the next month." & _
              vbCrLf & "A backup copy of this file is saved first.", vbYesNo + vbExclamation, TITLE) <> vbYes Then Exit Sub
    ut = (MsgBox("Use Tally's stock as next month's opening stock where you have imported it?" & vbCrLf & _
                 "(No = use this month's closing stock.)", vbYesNo + vbQuestion, TITLE) = vbYes)
    On Error GoTo Fail
    Busy True
    Dim msg As String
    msg = NewMonthCore(ut, True)
    Busy False
    MsgBox msg, vbInformation, TITLE
    Exit Sub
Fail:
    Busy False
    MsgBox "Stopped: " & Err.Description & vbCrLf & "Your backup copy is untouched.", vbExclamation, TITLE
End Sub

'-------------------------------------------------------------------- the buttons

Public Sub Setup()
    ' Puts the macro buttons on the Control sheet (run once, or again to rebuild them).
    Dim ws As Worksheet, shp As Shape, i As Long, names As Variant, caps As Variant, x As Double, y As Double
    Set ws = Host().Worksheets("Control")
    For i = ws.Shapes.Count To 1 Step -1
        If Left$(ws.Shapes(i).Name, 4) = "btn_" Then ws.Shapes(i).Delete
    Next i
    names = Array("ImportTallyMaster", "ImportTallyStock", "AddProduct", "AddMissingProducts", "UseTallyStockAsOpening", _
                  "CheckSales", "MarkBillsImported", "NewMonth", "SortSales")
    caps = Array("Import Tally master", "Import Tally stock", "Add product", "Add missing products", "Tally stock -> opening", _
                 "Check bills", "Mark bills imported", "New month", "Sort bills by date")
    x = ws.Range("B33").Left
    y = ws.Range("B33").Top
    For i = 0 To UBound(names)
        Set shp = ws.Shapes.AddShape(msoShapeRoundedRectangle, x + (i Mod 3) * 190, y + (i \ 3) * 40, 180, 32)
        shp.Name = "btn_" & names(i)
        shp.TextFrame.Characters.Text = caps(i)
        shp.OnAction = "'" & Host().Name & "'!" & names(i)
        shp.Fill.ForeColor.RGB = RGB(31, 78, 120)
        shp.Line.Visible = msoFalse
        shp.TextFrame.Characters.Font.Color = RGB(255, 255, 255)
        shp.TextFrame.Characters.Font.Bold = True
    Next i
    MsgBox "Buttons are on the Control sheet.", vbInformation, TITLE
End Sub
