
' ---- test harness (appended to the macro by tests/test_ssfc_macro.py, never shipped) ----
' The steps of ReconcileSSFC without its dialogs. The statement is read from sheets of this workbook:
' Rates!J1 names its trip sheets, J2 its bill sheet (empty: STMT / EXPENSES); J3 = "check" posts nothing.
Public Sub HarnessRun()
    Dim wsOut As Worksheet, wsTR As Worksheet, nm As Variant, monthRows As Collection, proof As String, mains As String, bills As String
    Set wsOut = ThisWorkbook.Worksheets("Rates")
    On Error GoTo Fail
    gPosting = False
    Set wsTR = ThisWorkbook.Worksheets(TR_SHEET)
    EnsureConfig
    If FindRegisterColumns(wsTR) <> "" Then wsOut.Range("H1").Value = "missing " & FindRegisterColumns(wsTR): Exit Sub
    gFile = "harness"
    mains = Txt(wsOut.Range("J1").Value): If mains = "" Then mains = "STMT"
    bills = Txt(wsOut.Range("J2").Value): If bills = "" Then bills = "EXPENSES"
    StartReading
    For Each nm In Split(mains, ",")
        ReadTrips ThisWorkbook.Worksheets(CStr(nm))
    Next nm
    DropRepeatedTables
    ReadBills ThisWorkbook.Worksheets(bills)
    gMonth = MonthOfText(gTitle)
    ResolveDates
    MapDeductions
    LoadRegister wsTR
    MatchTrips
    Set monthRows = MonthRowsOf(True)
    If Txt(wsOut.Range("J3").Value) <> "check" Then
        proof = PostStatement(wsTR, monthRows)
        Application.Calculate
        LoadRegister wsTR
    End If
    RunChecks
    BuildCheckSheet (proof <> "")
    If proof <> "" Then WriteLog
    Application.Calculate
    wsOut.Range("H1").Value = "done " & nT & " trips, month " & Format(gMonth, "yyyy-mm")
    wsOut.Range("H2").Value = proof
    wsOut.Range("H3").Value = VehiclesLeftOut()
    Exit Sub
Fail:
    Dim e As String: e = Err.Description
    If gPosting Then gPosting = False: e = e & " | put back " & TryPutBack(wsTR)
    wsOut.Range("H1").Value = "ERROR " & e
End Sub

' Restore, without its question
Public Sub HarnessRestore()
    Dim wsTR As Worksheet
    Set wsTR = ThisWorkbook.Worksheets(TR_SHEET)
    ThisWorkbook.Worksheets("Rates").Range("H4").Value = FindRegisterColumns(wsTR) & "lost " & PutBack(wsTR, LastRunNo())
End Sub

' what labels and amounts are read as: Rates!L1:L60 -> M (kind) and N (amount)
Public Sub HarnessWords()
    Dim ws As Worksheet, r As Long
    Set ws = ThisWorkbook.Worksheets("Rates")
    For r = 1 To 60
        If Txt(ws.Cells(r, 12).Value) <> "" Then
            ws.Cells(r, 13).Value = KindOf(CStr(ws.Cells(r, 12).Value))
            ws.Cells(r, 14).Value = IIf(IsNum(ws.Cells(r, 12).Value), Num(ws.Cells(r, 12).Value), "no")
        End If
    Next r
End Sub
