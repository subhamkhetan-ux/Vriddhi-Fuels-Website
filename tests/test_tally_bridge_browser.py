"""The real Tally web app with a synthetic Supabase boundary, on desktop/mobile."""
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import threading

import pytest

ROOT=Path(__file__).resolve().parents[1]
MOCK=r"""
window.__VF_TEST_SUPABASE_FACTORY = () => {
  window.bridgeCalls=[]; window.bridgeConfigured=true;
  const settings={company:'VRIDDHI FUELS (2026-27)',auto_clear:false};
  const series=[{key:'hsd',baseline:'10',rate:100},{key:'ms',baseline:'MS20',rate:110},{key:'xg',baseline:'XG1',rate:106}];
  let authCallback;
  const client={
    from(table){let single=false; const q={select(){return q},eq(){return q},order(){return q},range(){return q},limit(){return q},single(){single=true;return q},
      then(resolve){const data=table==='tally_settings'?settings:table==='tally_series'?series:table==='tally_vouchers'?(window.customerPriceVouchers||[]):table==='tally_parties'?(window.customerPriceParties||[]):table==='tally_customer_prices'?(window.customerPrices||[]):[];return Promise.resolve({data,error:null}).then(resolve)}};return q},
    rpc(name,args){window.bridgeCalls.push({name,args});
      if(window.bridgeNetworkError)return Promise.resolve({error:{message:'Connection unavailable'}});
      if(!window.bridgeConfigured)return Promise.resolve({error:{code:'PGRST202',message:'function tally_bridge_status does not exist'}});
      if(name==='tally_bridge_status')return Promise.resolve({data:{config:{active:window.bridgeOn!==false,ready:true,push_enabled:true},device:{label:'Office PC',last_seen:'2026-01-01T00:00:00Z',health:'online'},pending:2,attention:1,objects:1247,jobs:[{id:'job1',kind:'voucher',number:'101',voucher_id:'v1',state:'conflict',detail:'Tally and web versions differ.',updated_at:new Date().toISOString()}]}});
      if(name==='tally_bridge_control'&&['on','off'].includes(args.p_action))window.bridgeOn=args.p_action==='on';
      if(name==='tally_bridge_pair_code')return Promise.resolve({data:{company:settings.company,code:'c'.repeat(64)}});
      if(name==='tally_bridge_report')return Promise.resolve({data:{key:'report1',state:'pending',fetched_at:'2026-10-18T12:00:00Z',content:window.reportFixture || '<table><tr><td>Test Debtor</td><td>₹ 1,234.00</td></tr></table><script>parent.pwned=true</script><img src="https://attacker.invalid/leak">',params:args}});
      if(name==='tally_bridge_vouchers_xml')return Promise.resolve({data:window.bridgeVoucherXml||{},error:null});
      if(name==='tally_bridge_browse')return Promise.resolve({data:[{guid:'g1',updated_at:new Date().toISOString(),deleted:false,data:{number:'101',party:'Example Customer',voucher_type:'Sales'}}]});
      return Promise.resolve({data:null,error:null});
    },
    channel(){return {on(){return this},subscribe(){return this}}},
    auth:{onAuthStateChange(cb){authCallback=cb;window.testSignOut=()=>cb('SIGNED_OUT')},getSession(){return Promise.resolve({data:{session:{access_token:'tally-token',user:{id:'test-user',email:'test@vriddhi.local'}}}})},signOut(){authCallback('SIGNED_OUT');return Promise.resolve({})}}
  };return client;
};
"""


@pytest.fixture(scope="module")
def server():
    class Handler(SimpleHTTPRequestHandler):
        def log_message(self,*args): pass
    s=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(ROOT)))
    thread=threading.Thread(target=s.serve_forever,daemon=True);thread.start()
    yield f'http://127.0.0.1:{s.server_port}'
    s.shutdown();s.server_close();thread.join()


@pytest.fixture(scope="module")
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        executable=shutil.which('chromium') or shutil.which('chromium-browser')
        b=p.chromium.launch(executable_path=executable,headless=True,args=['--no-sandbox'])
        yield b
        b.close()


@pytest.mark.parametrize('width',[390,1280])
def test_connection_reports_and_signout(browser,server,width):
    page=browser.new_page(viewport={'width':width,'height':900})
    errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(server) else route.abort())
    page.add_init_script(MOCK)
    page.goto(server+'/tally/')
    page.locator('#btnBridge').click()
    page.locator('#bridgeState').filter(has_text='PC offline').wait_for()
    assert page.locator('#bridgePending').inner_text()=='2'
    page.locator('#bridgeFetch').click()
    page.locator('iframe.bridge-report').wait_for()
    page.frame_locator('iframe.bridge-report').get_by_text('Test Debtor',exact=True).wait_for()
    assert 'Saved from Tally' in page.locator('#bridgeReportTime').inner_text()
    assert 'Refresh queued' in page.locator('#bridgeReportTime').inner_text()
    frame=page.locator('iframe.bridge-report')
    assert frame.get_attribute('sandbox')==''
    assert '<script' not in frame.get_attribute('srcdoc')
    assert 'attacker.invalid' not in frame.get_attribute('srcdoc')
    assert page.evaluate('window.pwned') is None
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    frame.scroll_into_view_if_needed()
    page.screenshot(path=f'/tmp/tally-bridge-{width}.png',full_page=True)
    page.get_by_role('tab',name='Sync activity').click()
    assert page.get_by_role('button',name='Recheck Tally').count()==1
    page.get_by_role('tab',name='Tally data',exact=True).click()
    page.get_by_text('Example Customer',exact=True).wait_for()
    page.get_by_role('tab',name='Connect PC').click()
    page.get_by_role('button',name='Create pairing package').click()
    package=json.loads(page.locator('#bridgePairCode').input_value())
    assert package['protocol']==1 and package['company']=='VRIDDHI FUELS (2026-27)'
    assert page.evaluate('Object.keys(localStorage).some(k => /bridge|report|pair/i.test(k))') is False
    page.evaluate('window.testSignOut()')
    assert page.locator('#scrLogin').is_visible()
    assert page.locator('#scrBridge').inner_html()==''
    assert not page.locator('#btnBridge').is_visible()
    assert not errors
    page.close()


def test_missing_migration_has_actionable_setup_message(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.goto(server+'/tally/')
    page.locator('#btnBridge').wait_for()
    page.evaluate('window.bridgeConfigured=false')
    page.locator('#btnBridge').click()
    page.locator('#bridgeMessage').filter(has_text='database update has not been installed').wait_for()
    page.close()


@pytest.mark.parametrize('width',[390,1280])
def test_ledger_pdf_and_excel_preserve_snapshot_values(browser,server,tmp_path,width):
    import pymupdf as fitz
    import zipfile
    from xml.etree import ElementTree as ET
    page=browser.new_page(viewport={'width':width,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.goto(server+'/tally/')
    page.locator('#btnBridge').click()
    page.locator('#bridgeReport').select_option('ledger')
    page.locator('#bridgeLedger').fill('Test Debtor')
    fixture='<h2>Opening balance: 2,500.00 Dr</h2><table><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th>Debit</th><th>Credit</th></tr>'
    fixture+=''.join(f'<tr><td>2026-10-19</td><td>{i:06d}</td><td>Customer ₹ invoice {i}<br>Second line</td><td>1,234.50</td><td>0.00</td></tr>' for i in range(70))
    fixture+='<tr><td colspan="5">Closing balance: 88,915.00 Dr</td></tr></table><p>=HYPERLINK("https://attacker.invalid","click")</p>'
    page.evaluate('(s)=>window.reportFixture=s',fixture)
    page.locator('#bridgeFetch').click()
    page.locator('#bridgePdf:not([disabled])').wait_for()
    with page.expect_download() as download:
        page.locator('#bridgePdf').click()
    pdf=tmp_path/'ledger.pdf';download.value.save_as(pdf)
    assert download.value.suggested_filename.startswith('Tally-Test Debtor-')
    with fitz.open(pdf) as doc:
        assert len(doc)>1
        text='\n'.join(p.get_text() for p in doc)
        for value in ('000000','000069','Opening balance','Closing balance','₹','Second line','2026-10-18T12:00:00Z','Windows PC offline','Refresh pending'):
            assert value in text
        assert all(not p.get_links() for p in doc)
    with page.expect_download() as download:
        page.locator('#bridgeExcel').click()
    xlsx=tmp_path/'ledger.xlsx';download.value.save_as(xlsx)
    with zipfile.ZipFile(xlsx) as z:
        sheets=[ET.fromstring(z.read(n)) for n in z.namelist() if n.startswith('xl/worksheets/') and n.endswith('.xml')]
        assert all(not s.findall('.//{*}f') for s in sheets)
        assert any(c.get('t','n')=='n' and c.findtext('{*}v')=='1234.5' for s in sheets for c in s.findall('.//{*}c'))
        text=' '.join(''.join(s.itertext()) for s in sheets)
        if 'xl/sharedStrings.xml' in z.namelist():text+=' '+''.join(ET.fromstring(z.read('xl/sharedStrings.xml')).itertext())
        for value in ('000000','000069','1,234.50','=HYPERLINK','Closing balance: 88,915.00 Dr','2026-10-18T12:00:00Z','Windows PC offline'):
            assert value in text
    page.locator('#bridgeLedger').fill('Different ledger')
    assert page.locator('#bridgePdf').is_disabled() and page.locator('#bridgeExcel').is_disabled()
    assert 'Selection changed' in page.locator('#bridgeReportTime').inner_text()
    assert not errors
    page.close()


def test_manual_xml_export_fails_closed_when_bridge_status_is_unavailable(browser,server):
    page=browser.new_page();page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.goto(server+'/tally/');page.locator('#btnBridge').wait_for()
    check="async()=>{try{await VFTallyBridge.assertManual();return 'allowed'}catch(e){return e.message}}"
    assert 'duplicate posting' in page.evaluate(check)
    page.evaluate('window.bridgeNetworkError=true')
    assert 'blocked until' in page.evaluate(check)
    page.evaluate('window.bridgeNetworkError=false;window.bridgeConfigured=false')
    assert page.evaluate(check)=='allowed'
    page.close()


def test_import_from_tally_works_while_paired(browser,server,tmp_path):
    page=browser.new_page();page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.goto(server+'/tally/')
    page.locator('#bridgeHomeStatus').filter(has_text='PC offline').wait_for()  # the bridge is paired
    daybook=tmp_path/'DayBook.xml'
    daybook.write_text('<ENVELOPE><VOUCHER VCHTYPE="HSD CREDIT"><DATE>20261019</DATE><VOUCHERTYPENAME>HSD CREDIT</VOUCHERTYPENAME>'
        '<VOUCHERNUMBER>11</VOUCHERNUMBER><PARTYLEDGERNAME>Test Debtor</PARTYLEDGERNAME><ALLINVENTORYENTRIES.LIST>'
        '<RATE>100.00/LTR</RATE><AMOUNT>1000.00</AMOUNT><BILLEDQTY> 10.000 LTR</BILLEDQTY></ALLINVENTORYENTRIES.LIST></VOUCHER></ENVELOPE>')
    page.on('dialog',lambda d:d.accept())
    with page.expect_file_chooser() as chooser:
        page.locator('#btnImportDaybook').click()
    chooser.value.set_files(str(daybook))
    page.wait_for_function("window.bridgeCalls.some(c=>c.name==='tally_import_daybook')")
    call=page.evaluate("window.bridgeCalls.find(c=>c.name==='tally_import_daybook')")
    assert call['args']['p_vouchers'][0]['number']=='11'
    page.close()


@pytest.mark.parametrize('width',[390,1280])
def test_bridge_switches_off_and_on_from_the_connection_screen(browser,server,width):
    page=browser.new_page(viewport={'width':width,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.goto(server+'/tally/')
    page.on('dialog',lambda d:d.accept())
    page.locator('#btnBridge').click()
    toggle=page.get_by_role('switch',name='Sync vouchers with Tally')
    toggle.wait_for()
    page.wait_for_function("document.getElementById('bridgeMode').getAttribute('aria-checked')==='true'")
    toggle.click()
    page.wait_for_function("document.getElementById('bridgeMode').getAttribute('aria-checked')==='false'")
    assert page.evaluate("window.bridgeCalls.some(c=>c.name==='tally_bridge_control'&&c.args.p_action==='off')")
    assert 'Bridge off' in page.locator('#bridgeState').inner_text()
    assert 'works on its own' in page.locator('#bridgeModeHint').inner_text()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.wait_for_timeout(400)  # let the switch finish its transition
    page.screenshot(path=f'/tmp/tally-bridge-switch-{width}.png')
    toggle.click()
    page.wait_for_function("document.getElementById('bridgeMode').getAttribute('aria-checked')==='true'")
    assert not errors
    page.close()


def test_signout_during_export_cannot_download_previous_users_report(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.goto(server+'/tally/');page.locator('#btnBridge').click();page.locator('#bridgeFetch').click()
    page.locator('#bridgeExcel:not([disabled])').wait_for()
    page.evaluate("()=> {window.VFTallyExport.excel=()=>new Promise(resolve=>window.completeExport=()=>resolve(new Blob(['test'])));}")
    downloads=[];page.on('download',lambda d:downloads.append(d))
    page.locator('#bridgeExcel').click();page.evaluate('window.testSignOut(); window.completeExport()')
    page.wait_for_timeout(100)
    assert not downloads and page.locator('#scrBridge').inner_html()==''
    page.close()


def test_report_tabs_keyboard_navigation_and_theme(browser,server):
    page=browser.new_page(viewport={'width':320,'height':800},reduced_motion='reduce')
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.goto(server+'/tally/');page.locator('#btnBridge').click()
    reports=page.get_by_role('tab',name='Reports',exact=True)
    reports.focus();reports.press('ArrowLeft')
    setup=page.get_by_role('tab',name='Connect PC',exact=True)
    assert setup.evaluate('(el)=>el===document.activeElement')
    assert page.get_by_role('tabpanel',name='Connect PC').is_visible()
    assert page.locator('[role=tab][tabindex="0"]').count()==1
    setup.press('Home')
    assert page.get_by_role('tabpanel',name='Reports',exact=True).is_visible()
    reports.press('ArrowRight')
    assert page.get_by_role('tabpanel',name='Tally data',exact=True).is_visible()
    assert page.get_by_label('Search',exact=True).is_visible()
    page.locator('#btnTheme').click()
    assert page.evaluate('document.documentElement.dataset.theme')=='light'
    assert page.locator('meta[name="theme-color"]').get_attribute('content')=='#c64511'
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.reload();page.locator('#btnBridge').wait_for()
    assert page.evaluate('document.documentElement.dataset.theme')=='light'
    page.locator('#cardHSD').click()
    assert page.get_by_label('Quantity (Litres)',exact=True).is_visible()
    assert page.get_by_label('Vehicle number (optional)',exact=True).is_visible()
    page.close()


def test_report_request_shows_progress_and_recovers_after_error(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""const originalFactory=window.__VF_TEST_SUPABASE_FACTORY;
      window.__VF_TEST_SUPABASE_FACTORY=()=>{
        const client=originalFactory(),rpc=client.rpc;
        client.rpc=(name,args)=>name==='tally_bridge_report'
          ? new Promise(resolve=>window.finishRequest=()=>resolve({error:{message:'Please reconnect and try again.'}}))
          : rpc(name,args);
        return client;
      };""")
    page.goto(server+'/tally/');page.locator('#btnBridge').click();page.locator('#bridgeFetch').click()
    assert page.get_by_role('button',name='Requesting…',exact=True).is_disabled()
    assert page.locator('#bridgeCached').is_disabled()
    assert page.get_by_role('tabpanel').get_attribute('aria-busy')=='true'
    page.evaluate('window.finishRequest()')
    page.locator('#bridgeMessage').filter(has_text='Please reconnect').wait_for()
    assert page.get_by_role('button',name='Fetch from Tally',exact=True).is_enabled()
    assert page.locator('#bridgeCached').is_enabled()
    assert page.get_by_role('tabpanel').get_attribute('aria-busy') is None
    page.close()


# Records the pages instead of making a real PDF, so no CDN is needed.
FAKE_JSPDF="""window.jspdf={jsPDF:class{constructor(o){this.pages=1;this.images=[];window.pdfMade=this;this.format=o.format}
  addPage(){this.pages++} addImage(src){this.images.push(src.slice(0,23))}
  output(){return new Blob(['%PDF-fake'],{type:'application/pdf'})}}};"""
IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
SHARE_STUB="""navigator.canShare=(d)=>!!(d&&d.files);
navigator.share=(d)=>{window.shared=d.files.map(f=>({name:f.name,type:f.type}));return Promise.resolve()};
window.print=()=>{window.printCalled=true};"""


def _customer_price_page(browser,server,**page_options):
    """Exercise the real persistent backend without accessing live business records."""
    def voucher(number,day,rate,series='hsd',party='Alpha Customer',**extra):
        return dict(seriesKey=series,number=number,dateISO=day,party=party,
                    rate=rate,qty=10,amount=rate*10,partyAmt=rate*10,roff=0,source='tally',**extra)
    data={
        'company':'Test Company','autoClear':False,'companyFy':False,
        'series':{'hsd':{'last':'0','rate':100},'ms':{'last':'MS0','rate':110},'xg':{'last':'XG0','rate':106}},
        'parties':['Alpha Customer','New Customer'],'queue':[],
        'history':[
            voucher('14','2025-01-02',94),voucher('12','2025-01-01',90),
            voucher('13','2025-01-02',93),voucher('MS2','2025-01-02',105,'ms'),
            voucher('99','2099-01-01',99),voucher('98','2025-01-03',98,bridgeState='deleted'),
            voucher('97','2025-01-03',97,bridgeState='conflict'),
            voucher('96','2025-01-03',96,party='Alpha Customer Ltd'),
            voucher('95','2025-01-05',95,bridgeState='deleted'),
        ]
    }
    page=browser.new_page(viewport={'width':390,'height':900},service_workers='block',**page_options)
    def route(r):
        if r.request.url==server+'/tally/config.js':r.fulfill(content_type='application/javascript',body='window.VRIDDHI_TALLY_CONFIG={};')
        elif r.request.url.endswith('/jspdf.umd.min.js'):r.fulfill(content_type='application/javascript',body=FAKE_JSPDF)
        elif r.request.url.startswith(server):r.continue_()
        else:r.abort()
    page.route('**/*',route)
    page.add_init_script("if(!localStorage.getItem('vf_tally_v1'))localStorage.setItem('vf_tally_v1',"+json.dumps(json.dumps(data))+");")
    page.goto(server+'/tally/');page.locator('#cardHSD').wait_for()
    return page


def test_customer_price_is_saved_and_reused_on_next_invoice(browser,server):
    page=_customer_price_page(browser,server)
    page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Alpha Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='94.00'
    assert 'invoice #14' in page.locator('#priceHint').inner_text()
    page.locator('#fQty').fill('10')
    assert page.locator('#fAmt').input_value()=='940.00'
    page.locator('#fPrice').fill('97.50')
    assert page.locator('#fAmt').input_value()=='975.00'
    page.locator('#btnSave').click();page.locator('#scrHome.on').wait_for()
    # Reopening the app proves the suggestion is sourced from the saved invoice.
    page.reload();page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Alpha Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='97.50'
    page.locator('#btnBill').click();page.locator('#blPrice').wait_for()
    assert page.locator('#blPrice').input_value()=='97.50'
    assert page.evaluate("JSON.parse(localStorage.getItem('vf_tally_v1')).series.hsd.rate")==100
    page.close()


def test_customer_price_product_date_and_manual_override_are_independent(browser,server):
    page=_customer_price_page(browser,server)
    page.locator('#cardHSD').click();page.locator('#fQty').fill('10')
    page.locator('#fPartyList').get_by_role('button',name='Alpha Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='94.00'
    assert page.locator('#fAmt').input_value()=='940.00'
    page.locator('#prodMs').click()
    assert page.locator('#fPrice').input_value()=='105.00'
    assert page.locator('#fAmt').input_value()=='1050.00'
    page.locator('#prodXg').click()
    assert page.locator('#fPrice').input_value()=='106.00'
    assert 'No earlier' in page.locator('#priceHint').inner_text()
    page.locator('#prodHsd').click()
    page.locator('#fDate').fill('2025-01-01');page.locator('#fDate').dispatch_event('change')
    assert page.locator('#fPrice').input_value()=='90.00'
    page.locator('#fPrice').fill('88.00')
    page.locator('#fDate').fill('2025-01-02');page.locator('#fDate').dispatch_event('change')
    assert page.locator('#fPrice').input_value()=='88.00'
    page.locator('#btnChangeParty').click()
    page.locator('#fPartyList').get_by_role('button',name='New Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='100.00'
    # An unsaved rate is never remembered for another invoice.
    page.locator('#fPrice').fill('77.00');page.locator('#btnBack').click();page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Alpha Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='94.00'
    page.close()


def test_editing_an_existing_invoice_keeps_its_saved_rate(browser,server):
    page=_customer_price_page(browser,server)
    page.on('dialog',lambda dialog:dialog.accept())
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.get_by_role('button',name='01/01/2025',exact=False).click()
    page.get_by_role('button',name='Alter old voucher 12',exact=True).click()
    assert page.locator('#fPrice').input_value()=='90.00'
    page.locator('#btnChangeParty').click()
    page.locator('#fPartyList').get_by_role('button',name='New Customer',exact=True).click()
    page.locator('#fDate').fill('2025-02-01');page.locator('#fDate').dispatch_event('change')
    assert page.locator('#fPrice').input_value()=='90.00'
    assert "voucher's saved rate" in page.locator('#priceHint').inner_text()
    page.close()


def test_customer_price_uses_the_shared_cloud_invoice_history(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""window.customerPriceParties=[{name:'Cloud Customer'}];
      window.customerPriceVouchers=[{
        id:'shared-voucher',series:'hsd',number:'15',date:'2025-01-02',party:'Cloud Customer',
        qty:'10.000',rate:'91.25',item_amt:'912.50',party_amt:'912.50',roff:'0',
        status:'history',source:'tally',bridge_state:'synced',created_at:'2025-01-02T12:00:00Z'
      }];""")
    page.goto(server+'/tally/');page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Cloud Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='91.25'
    assert 'invoice #15' in page.locator('#priceHint').inner_text()
    page.locator('#fAmt').fill('912.50')
    assert page.locator('#fQty').input_value()=='10.000'
    page.locator('#prodMs').click()
    assert page.locator('#fPrice').input_value()=='110.00'
    assert page.locator('#fAmt').input_value()=='912.50'
    assert page.locator('#fQty').input_value()=='8.295'
    page.close()



def test_customer_price_memory_outlives_the_cleared_vouchers(browser,server):
    """Cloud: a customer billed months ago, whose vouchers are long cleared, gets that price."""
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""window.customerPriceParties=[{name:'Seasonal Customer'},{name:'Cloud Customer'}];
      window.customerPrices=[
        {party:'Seasonal Customer',series:'hsd',date:'2025-03-01',rate:'89.75',number:'9'},
        {party:'Seasonal Customer',series:'hsd',date:'2099-01-01',rate:'120.00',number:'99'},
        {party:'Seasonal Customer',series:'ms',date:'2025-03-02',rate:'104.40',number:'MS4'},
        {party:'Cloud Customer',series:'hsd',date:'2025-01-01',rate:'80.00',number:'14'}];
      window.customerPriceVouchers=[{
        id:'kept',series:'hsd',number:'15',date:'2025-01-02',party:'Cloud Customer',
        qty:'10.000',rate:'91.25',item_amt:'912.50',party_amt:'912.50',roff:'0',
        status:'history',source:'tally',bridge_state:'synced',created_at:'2025-01-02T12:00:00Z'}];""")
    page.goto(server+'/tally/');page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Seasonal Customer',exact=True).click()
    # the latest remembered price up to the voucher's date (not one dated later)
    assert page.locator('#fPrice').input_value()=='89.75'
    assert 'invoice #9 · 01/03/2025' in page.locator('#priceHint').inner_text()
    page.locator('#prodMs').click()
    assert page.locator('#fPrice').input_value()=='104.40'
    # a newer voucher still here wins over an older remembered price
    page.locator('#prodHsd').click();page.locator('#btnChangeParty').click()
    page.locator('#fPartyList').get_by_role('button',name='Cloud Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='91.25'
    page.close()


def test_local_price_memory_survives_auto_clear(browser,server):
    page=_customer_price_page(browser,server)
    # bill a customer, then let auto-clear drop every voucher older than two days
    page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='New Customer',exact=True).click()
    page.locator('#fDate').fill('2025-02-01');page.locator('#fDate').dispatch_event('change')
    page.locator('#fQty').fill('10');page.locator('#fPrice').fill('93.40')
    page.locator('#btnSave').click();page.locator('#scrHome.on').wait_for()
    page.evaluate("()=>{const s=JSON.parse(localStorage.getItem('vf_tally_v1'));s.autoClear=true;localStorage.setItem('vf_tally_v1',JSON.stringify(s));}")
    page.reload();page.locator('#cardHSD').wait_for()
    stored=page.evaluate("JSON.parse(localStorage.getItem('vf_tally_v1'))")
    assert not [v for v in stored['queue']+stored['history'] if v['party']=='New Customer']
    assert {'party':'New Customer','seriesKey':'hsd','dateISO':'2025-02-01','rate':93.4} .items() <= next(p for p in stored['prices'] if p['party']=='New Customer').items()
    page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='New Customer',exact=True).click()
    assert page.locator('#fPrice').input_value()=='93.40'
    page.close()


LEDGER_MOCK=r"""
window.__VF_TEST_LEDGER_FACTORY=(url,key,opts)=>{
  window.ledgerClient={url,key,opts};let session=window.ledgerSignedIn?{user:{id:'l'}}:null;
  return {auth:{getSession:()=>Promise.resolve({data:{session}}),
      signInWithPassword:({email,password})=>{window.ledgerLogin={email,password};
        if(password!=='ledger-pass')return Promise.resolve({error:{message:'Invalid login'}});
        session={user:{id:'l'}};return Promise.resolve({data:{session},error:null})},
      signOut:()=>{session=null;return Promise.resolve({})}},
    rpc:(name)=>Promise.resolve(name==='ledger_po_data'?{data:window.ledgerData,error:null}
      :name==='ledger_tanker_list'?{data:window.ledgerTanker||[],error:null}:{data:null,error:{message:'unknown'}})};
};
"""

# The Master Ledger's Tanker Master as the Ledger app stores it (synthetic customers).
def _tanker(company,line1,po=''):
    return dict(company=company,hsd_rate=120.25,address=[line1,'Jharsuguda','GSTIN: 21ZZZZZ0000Z1Z0'],
                payment=['Payment Details:','Account No. – 000111222','IFSC Code – TEST0000001','Branch Name- TEST BANK','Beneficiary Name- VRIDDHI FUELS'],
                po_label='P.O. No.:' if po else '',po_no=po,price_tier='A',seq=1,updated_at='2026-10-24T05:00:00+00:00')
TANKER=[_tanker('Twin Steel Ltd','Plot 9, Steel Road,','OLD-PO'),_tanker('Aryan Ispat & Power Private Ltd.','Bomaloi,','ARYAN-PO-7'),
        _tanker('SMC Power Generation LTD, UNIT I','Hirma,'),_tanker('SMC Power Generation LTD, UNIT II','Hirma Unit 2,'),
        _tanker('Grk Logistics Private Limited','Lakhanpur,')]
TANKER_SCRIPT='window.ledgerTanker='+json.dumps(TANKER)+';'


def test_tanker_bill_takes_the_open_po_from_the_ledger(browser,server):
    """Ledger bills used 6,000 L of PO-A (10,000); a voucher here the Ledger has not imported yet
    uses 3,000 more, so today's 5,000 L bill no longer fits PO-A and gets PO-B."""
    page=browser.new_page(viewport={'width':390,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    requested=[];page.on('request',lambda r:requested.append(r.url))
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK);page.add_init_script(TANKER_SCRIPT)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');
      const row=(id,number,qty)=>({id,series:'hsd',number,date:today,party:'Twin Steel Ltd',vehicle:'OD01',qty:String(qty),
        rate:'100',item_amt:String(qty*100),party_amt:String(qty*100),roff:'0',status:'pending',source:'app',bridge_state:'unlinked',
        created_at:new Date().toISOString()});
      window.customerPriceParties=[{name:'Twin Steel Ltd'}];
      window.customerPriceVouchers=[row('v1','701',3000),row('v2','702',5000)];
      window.ledgerData={groups:[{code:'Twin_Bulk',title:'Twin Steel Ltd — Bulk',kind:'po',units:[]}],
        members:[{id:1,name:'TWIN STEEL LIMITED',key:'twin',group:'Twin_Bulk',archived:false}],
        pos:[{id:1,group_code:'Twin_Bulk',unit:'',po_no:'PO-A',allotted:10000,seq:1},{id:2,group_code:'Twin_Bulk',unit:'',po_no:'PO-B',allotted:20000,seq:2}],
        bills:[{id:9,group:'Twin_Bulk',product:'HSD',date:'2026-04-02',bill_no:'600',qty:6000,unit:'',po_mode:'auto',po_fixed:'',seq:1}]};
    })();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 702').click()
    page.locator('#blLedgerForm').wait_for()
    assert 'Connect the Ledger once' in page.locator('#blPoHint').inner_text()
    # Not connected yet: no customer details from anywhere else.
    assert 'Tanker Master is not loaded' in page.locator('#blWarn').inner_text()
    assert page.locator('#blPA1').text_content()==''
    page.locator('#blLedgerEmail').fill('owner@example.com');page.locator('#blLedgerPass').fill('ledger-pass')
    page.locator('#blLedgerGo').click()
    page.wait_for_function("document.getElementById('blPo').value==='PO-B'")
    # Connected: address and payment lines from the Ledger's Tanker Master.
    assert page.locator('#blPA1').text_content()=='Plot 9, Steel Road,'
    assert page.locator('#blPA3').text_content()=='GSTIN: 21ZZZZZ0000Z1Z0'
    assert page.locator('#blPPay1').text_content()=='Account No. – 000111222'
    # The rate is the voucher's, not the Tanker Master's (120.25 there).
    assert page.locator('#blPrice').input_value()=='100.00' and page.locator('#blRateHint').count()==0
    assert 'Tanker Master from the Ledger' in page.locator('#blStatus').inner_text()
    assert page.locator('#blWarn').is_hidden()
    assert '15,000 L left after this bill' in page.locator('#blPoHint').inner_text()
    assert page.locator('#blPPoVal').text_content()=='PO-B'  # printed on the bill
    assert page.locator('#blLedgerForm').is_hidden()
    assert page.evaluate("window.ledgerClient.opts.auth.storageKey")=='vf-tally-ledger-auth'
    # Fewer litres fit the 1,000 L still on PO-A; a P.O. No. typed by hand is kept.
    page.locator('#blQty').fill('1000')
    page.wait_for_function("document.getElementById('blPo').value==='PO-A'")
    page.locator('#blPo').fill('MANUAL-1')
    page.locator('#blQty').fill('4000')
    page.wait_for_function("document.getElementById('blPoHint').textContent.includes('Kept the P.O. No. you typed')")
    assert page.locator('#blPo').input_value()=='MANUAL-1'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not [u for u in requested if 'tanker_billing' in u]  # the Tanker Billing workbook is not used
    assert not errors
    page.close()


def test_select_po_sheet_rule_asks_to_pick_when_several_pos_fit(browser,server):
    """The Bulk sheet's newer PO No. formula ("Select PO ▼"): PO-A and PO-B both have room for
    the 5,000 L bill, so nothing is filled in and the bill offers both to pick from."""
    page=browser.new_page(viewport={'width':390,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK);page.add_init_script(TANKER_SCRIPT)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');window.ledgerSignedIn=true;
      window.customerPriceParties=[{name:'Twin Steel Ltd'}];
      window.customerPriceVouchers=[{id:'v2',series:'hsd',number:'702',date:today,party:'Twin Steel Ltd',vehicle:'OD01',qty:'5000',
        rate:'100',item_amt:'500000',party_amt:'500000',roff:'0',status:'pending',source:'app',bridge_state:'unlinked',created_at:new Date().toISOString()}];
      window.ledgerData={groups:[{code:'Twin_Bulk',title:'Twin Steel Ltd — Bulk',kind:'po',units:[],po_rule:'pick'}],
        members:[{id:1,name:'TWIN STEEL LIMITED',key:'twin',group:'Twin_Bulk',archived:false}],
        pos:[{id:1,group_code:'Twin_Bulk',unit:'',po_no:'PO-A',allotted:10000,seq:1},{id:2,group_code:'Twin_Bulk',unit:'',po_no:'PO-B',allotted:20000,seq:2},
             {id:3,group_code:'Twin_Bulk',unit:'',po_no:'PO-C',allotted:1000,seq:3}],
        bills:[]};})();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 702').click()
    page.wait_for_function("document.getElementById('blPoHint').textContent.includes('pick one')")
    hint=page.locator('#blPoHint').inner_text()
    assert 'PO-A (10,000 L)' in hint and 'PO-B (20,000 L)' in hint and 'PO-C' not in hint
    assert page.locator('#blPo').input_value()==''                          # not filled in by itself
    assert page.locator('#blPoPick button').all_inner_texts()==['PO-A','PO-B']
    page.get_by_role('button',name='Use P.O. PO-B').click()
    assert page.locator('#blPo').input_value()=='PO-B' and page.locator('#blPoPick').is_hidden()
    assert page.locator('#blPPoVal').text_content()=='PO-B'                 # printed on the bill
    page.locator('#blQty').fill('4000')                                      # the pick is kept
    page.wait_for_function("document.getElementById('blPoHint').textContent.includes('Kept the P.O. No. you typed')")
    assert page.locator('#blPo').input_value()=='PO-B' and page.locator('#blPoPick').is_hidden()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors
    page.close()


def test_the_ledger_login_kept_on_the_server_needs_no_sign_in_here(browser,server):
    """tally-ledger answers with the ledger login kept on the server: the bill gets its PO and
    Tanker Master lines with this device's Tally login alone, and no ledger sign-in is asked for."""
    page=browser.new_page(viewport={'width':390,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    asked=[]
    def tally_ledger(route):
        body=json.loads(route.request.post_data or '{}');asked.append((route.request.headers.get('authorization'),body['fn']))
        data={'ledger_whoami':{'member':True,'email':'reader@example.com'},'ledger_tanker_list':TANKER,
              'ledger_po_data':{'groups':[{'code':'Twin_Bulk','title':'Twin Steel Ltd — Bulk','kind':'po','units':[]}],
                'members':[{'id':1,'name':'TWIN STEEL LIMITED','key':'twin','group':'Twin_Bulk','archived':False}],
                'pos':[{'id':1,'group_code':'Twin_Bulk','unit':'','po_no':'PO-A','allotted':10000,'seq':1}],'bills':[]}}[body['fn']]
        route.fulfill(status=200,content_type='application/json',body=json.dumps({'ok':True,'data':data}))
    page.route('**/functions/v1/tally-ledger',tally_ledger)
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');
      window.customerPriceParties=[{name:'Twin Steel Ltd'}];
      window.customerPriceVouchers=[{id:'v2',series:'hsd',number:'702',date:today,party:'Twin Steel Ltd',vehicle:'OD01',qty:'5000',
        rate:'100',item_amt:'500000',party_amt:'500000',roff:'0',status:'pending',source:'app',bridge_state:'unlinked',created_at:new Date().toISOString()}];
    })();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 702').click()
    page.wait_for_function("document.getElementById('blPo').value==='PO-A'")
    assert page.locator('#blPA1').text_content()=='Plot 9, Steel Road,'      # the Tanker Master, through the server too
    assert page.locator('#blLedgerForm').is_hidden()
    assert {f for _,f in asked}>={'ledger_whoami','ledger_po_data','ledger_tanker_list'}
    assert all(a=='Bearer tally-token' for a,_ in asked)                     # asked with the Tally login
    assert page.evaluate('window.ledgerLogin===undefined')                    # no ledger sign-in on this device
    assert not errors
    page.close()


def test_tanker_bill_takes_the_tanker_master_po_without_a_ledger_group(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK);page.add_init_script(TANKER_SCRIPT)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');window.ledgerSignedIn=true;
      window.customerPriceVouchers=[{id:'v1',series:'hsd',number:'801',date:today,party:'Aryan Ispat & Power Private Ltd.',qty:'1000',
        rate:'100',item_amt:'100000',party_amt:'100000',roff:'0',status:'pending',source:'app',bridge_state:'unlinked',created_at:new Date().toISOString()}];
      window.ledgerData={groups:[],members:[],pos:[],bills:[]};})();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 801').click()
    page.wait_for_function("document.getElementById('blPoHint').textContent.includes('Not a PO customer')")
    assert page.locator('#blPo').input_value()=='ARYAN-PO-7'
    assert page.locator('#blPA1').text_content()=='Bomaloi,'
    page.close()



def test_unit_wise_po_comes_from_the_unit_in_the_customer_name(browser,server):
    page=browser.new_page(viewport={'width':390,'height':900})
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');window.ledgerSignedIn=true;
      const row=(id,number,party,qty)=>({id,series:'hsd',number,date:today,party,qty:String(qty),rate:'99.5',item_amt:String(qty*99.5),
        party_amt:String(qty*99.5),roff:'0',status:'pending',source:'app',bridge_state:'unlinked',created_at:new Date().toISOString()});
      window.customerPriceVouchers=[row('v1','4331','SMC Power Generation LTD, UNIT II',12000),row('v2','4332','SMC Power Generation Ltd',3000)];
      window.ledgerData={groups:[{code:'SMC_Bulk',title:'SMC — Bulk',kind:'po_units',units:['UNIT 1','UNIT 2']}],
        members:[{id:1,name:'SMC Power Generation LTD, UNIT II',group:'SMC_Bulk',archived:false},{id:2,name:'SMC Power Generation Ltd',group:'SMC_Bulk',archived:false}],
        pos:[{id:1,group_code:'SMC_Bulk',unit:'UNIT 1',po_no:'U1-PO',allotted:50000,seq:1},{id:2,group_code:'SMC_Bulk',unit:'UNIT 2',po_no:'4500220906',allotted:60000,seq:1}],
        bills:[{id:9,group:'SMC_Bulk',product:'HSD',date:'2026-04-02',bill_no:'100',qty:2000,unit:'UNIT 1',customer:'SMC Power Generation Ltd',po_mode:'auto',po_fixed:'',seq:1}]};
    })();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 4331').click()
    page.wait_for_function("document.getElementById('blPo').value==='4500220906'")
    assert 'for UNIT 2' in page.locator('#blPoHint').inner_text() and '48,000 L left after this bill' in page.locator('#blPoHint').inner_text()
    page.goto(server+'/tally/')
    # No unit in the name: the customer's last Ledger bill was UNIT 1.
    page.get_by_role('button',name='Create bill for voucher 4332').click()
    page.wait_for_function("document.getElementById('blPo').value==='U1-PO'")
    page.close()


def test_stock_summary_is_product_wise_then_date_wise(browser,server):
    page=_customer_price_page(browser,server)
    # its own card on the home screen, already expanded
    table=page.locator('#ssHomeTable')
    # Products like Tally's Stock Summary; a voucher deleted in Tally is not counted.
    assert 'High Speed Diesel' in table.inner_text() and 'Motor Spirit' in table.inner_text()
    total=table.locator('.ss-total')
    assert '70.000' in total.inner_text() and '₹6,740.00' in total.inner_text()
    assert '7 vouchers' in total.inner_text()
    assert page.locator('#ssHomePeriod').inner_text()=='01/01/2025 to 01/01/2099'
    assert table.get_by_role('button',name='XtraGreen Diesel',exact=False).count()==0  # nothing to open
    table.get_by_role('button',name='High Speed Diesel',exact=False).click()
    assert page.locator('#hdrTitle').inner_text()=='High Speed Diesel'
    rows=page.locator('#ssTable button.ss-row')
    assert rows.first.locator('b').inner_text()=='01/01/2099'
    assert '05/01/2025' not in page.locator('#ssTable').inner_text()  # only a voucher deleted in Tally that day
    assert '₹5,690.00' in page.locator('#ssTable .ss-total').inner_text()
    page.get_by_role('button',name='02/01/2025',exact=False).click()
    assert page.locator('#histList .vitem').count()==2
    assert '₹1,870.00' in page.locator('#ssFoot').inner_text()
    # Back steps up one level at a time, then to the home card.
    page.locator('#btnBack').click()
    assert page.locator('#hdrTitle').inner_text()=='High Speed Diesel'
    page.locator('#btnBack').click()
    page.locator('#scrHome.on').wait_for()
    # search across every product and date
    page.locator('#btnHistory').click()
    assert page.locator('#hdrTitle').inner_text()=='Stock Summary'
    page.locator('#histSearch').fill('MS2')
    assert page.locator('#histList .vitem').count()==1
    assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
    page.close()


def test_ios_prints_the_bill_and_slip_through_the_share_sheet(browser,server):
    page=_customer_price_page(browser,server,user_agent=IPHONE)
    page.add_init_script(SHARE_STUB);page.reload();page.locator('#cardHSD').wait_for()
    # the bill: both pages become an A4 PDF for the share sheet's Print
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.get_by_role('button',name='01/01/2025',exact=False).click()
    page.get_by_role('button',name='Create bill for voucher 12',exact=True).click()
    page.locator('#blPrint').click()
    sheet=page.locator('#vf-share')
    sheet.get_by_role('heading',name='Ready to print').wait_for()
    assert page.evaluate('pdfMade.pages')==2
    assert page.evaluate('pdfMade.format')==[595.28,841.89]
    assert page.evaluate('pdfMade.images.every(s=>s.startsWith("data:image/jpeg"))')
    sheet.get_by_role('button',name='Print / Save PDF').click()
    sheet.wait_for(state='detached')
    assert page.evaluate('shared')==[{'name':'Bill-12.pdf','type':'application/pdf'}]
    assert not page.evaluate('!!window.printCalled')
    # a voucher's fuel slip: A5, same route
    page.locator('#btnBack').click();page.locator('#btnBack').click();page.locator('#btnBack').click()
    page.locator('#scrHome.on').wait_for();page.locator('#cardHSD').click()
    page.locator('#fPartyList').get_by_role('button',name='Alpha Customer',exact=True).click()
    page.locator('#fQty').fill('10');page.locator('#btnSlipPrint').click()
    sheet.get_by_role('heading',name='Ready to print').wait_for()
    assert page.evaluate('pdfMade.format')==[420,595]
    sheet.get_by_role('button',name='Print / Save PDF').click()
    assert page.evaluate('shared[0].name').endswith('.pdf')
    # the slip PDF download goes to the same sheet instead of a dead link
    page.locator('#btnSlipPdf').click()
    sheet.get_by_role('heading',name='PDF ready').wait_for()
    sheet.get_by_role('button',name='Close').click()
    sheet.wait_for(state='detached')
    page.close()


def test_desktop_bill_print_still_uses_the_browser_print(browser,server):
    page=_customer_price_page(browser,server)
    page.add_init_script(SHARE_STUB);page.reload();page.locator('#cardHSD').wait_for()
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.get_by_role('button',name='01/01/2025',exact=False).click()
    page.get_by_role('button',name='Create bill for voucher 12',exact=True).click()
    page.locator('#blPrint').click()
    assert page.evaluate('window.printCalled')
    assert page.locator('#vf-share').count()==0
    page.close()


TALLY_LEDGER=('<table><tr><td>Date</td><td>Particulars</td><td>Vch Type</td><td>Vch No.</td><td>Debit</td><td>Credit</td></tr>'
    '<tr><td></td><td>Opening Balance</td><td></td><td></td><td>2,45,000.00</td><td></td></tr>'
    +''.join(f'<tr><td>{i+1}-Oct-26</td><td>SALE (HSD)</td><td>HSD CREDIT</td><td>{4200+i}</td><td>50,706.79</td><td></td></tr>' for i in range(60))
    +'<tr><td></td><td></td><td></td><td></td><td>32,87,407.40</td><td>0.00</td></tr>'
    '<tr><td></td><td>Closing Balance</td><td></td><td></td><td></td><td>32,87,407.40</td></tr></table>')


def _ledger_report(browser,server,**page_options):
    page=browser.new_page(viewport={'width':390,'height':900},**page_options)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(SHARE_STUB)
    page.goto(server+'/tally/');page.locator('#btnBridge').click()
    page.locator('#bridgeReport').select_option('ledger');page.locator('#bridgeLedger').fill('Keshav Minerals')
    page.locator('#bridgeFrom').fill('2026-10-01');page.locator('#bridgeTo').fill('2026-10-23')
    page.evaluate('(s)=>window.reportFixture=s',TALLY_LEDGER)
    page.locator('#bridgeFetch').click();page.locator('iframe.bridge-report').wait_for()
    return page,errors


def test_report_is_shown_in_tallys_print_layout(browser,server):
    page,errors=_ledger_report(browser,server)
    doc=page.locator('iframe.bridge-report').get_attribute('srcdoc')
    for line in ('<div class="co">VRIDDHI FUELS</div>','GSTIN/UIN: 21AATFV8250A1Z8','<div class="ledger">Keshav Minerals</div>',
                 '<div class="title">Ledger Account</div>','<div class="period">1-Oct-26 to 23-Oct-26</div>'):
        assert line in doc
    frame=page.frame_locator('iframe.bridge-report')
    # column headings ruled, amounts and their headings right-aligned, totals bold
    assert frame.locator('tr.h').count()==1 and frame.locator('tr.t').count()==1 and frame.locator('tr.b').count()==2
    align=lambda text:frame.get_by_text(text,exact=True).first.evaluate('e=>getComputedStyle(e).textAlign')
    assert align('Debit')=='right' and align('50,706.79')=='right' and align('SALE (HSD)')=='left'
    assert frame.get_by_text('32,87,407.40',exact=True).first.evaluate('e=>getComputedStyle(e).fontWeight')=='700'
    assert not errors
    page.close()


def test_ios_prints_the_report_through_the_share_sheet(browser,server):
    page,errors=_ledger_report(browser,server,user_agent=IPHONE)
    page.evaluate("""()=>{navigator.share=d=>d.files[0].arrayBuffer().then(b=>{
      const u=new Uint8Array(b);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));
      window.shared=[{name:d.files[0].name,type:d.files[0].type}];window.sharedPdf=btoa(s);})}""")
    page.locator('#bridgePrint:not([disabled])').click()
    sheet=page.locator('#vf-share');sheet.get_by_role('heading',name='Ready to print').wait_for(timeout=30000)
    sheet.get_by_role('button',name='Print / Save PDF').click();page.wait_for_function('window.sharedPdf')
    assert page.evaluate('shared')==[{'name':'Tally-Keshav Minerals-2026-10-01-2026-10-23.pdf','type':'application/pdf'}]
    assert not page.evaluate('!!window.printCalled')
    import base64, pymupdf
    with pymupdf.open(stream=base64.b64decode(page.evaluate('sharedPdf')),filetype='pdf') as doc:
        assert len(doc)==2 and doc[0].rect.width<doc[0].rect.height  # A4 portrait, like Tally
        first,second=doc[0].get_text(),doc[1].get_text()
        for value in ('VRIDDHI FUELS','Keshav Minerals','Ledger Account','1-Oct-26 to 23-Oct-26','Page 1'):
            assert value in first
        assert 'Debit' in second and '(continued)' in second and 'Closing Balance' in second  # headings repeat
    assert not errors
    page.close()


def test_a_tally_edit_the_app_cannot_hold_shows_its_reason_and_can_be_read_again(browser,server):
    page=browser.new_page()
    errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""window.customerPriceVouchers=[{
        id:'changed-voucher',series:'hsd',number:'4359',date:'2026-10-22',party:'Harnoor',
        qty:'10.000',rate:'91.25',item_amt:'912.50',party_amt:'912.50',roff:'0',status:'history',source:'app',
        bridge_state:'unsupported',bridge_note:'Extra ledger in Tally: Freight',created_at:'2026-10-22T12:00:00Z'
      }];""")
    page.goto(server+'/tally/')
    page.locator('#btnBridge').click()
    page.get_by_role('tab',name='Sync activity').click()
    row=page.locator('#bridgeChanged p').filter(has_text='#4359')
    row.wait_for()
    assert 'Extra ledger in Tally: Freight' in row.inner_text()
    row.get_by_role('button',name='Read again from Tally').click()
    page.wait_for_function("window.bridgeCalls.some(c => c.name==='tally_bridge_control' && c.args.p_action==='use_tally' && c.args.p_voucher==='changed-voucher')")
    assert page.evaluate("VFTallyBridge.label('unsupported','Extra ledger in Tally: Freight')")=='Changed in Tally: Extra ledger in Tally: Freight'
    assert not errors
    page.close()


BULK_PDF="""window.jspdf={jsPDF:class{constructor(o){this.sizes=[o.format];this.images=[];window.pdfMade=this}
  addPage(f){this.sizes.push(f)} addImage(src){this.images.push(src.slice(0,23))}
  output(){return new Blob(['%PDF-fake'],{type:'application/pdf'})}}};
window.downloads=[];HTMLAnchorElement.prototype.click=function(){window.downloads.push(this.download)};"""


def test_bulk_bills_and_slips_for_the_ledgers_bulk_customers_in_one_pdf(browser,server):
    page=browser.new_page(viewport={'width':390,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
        if r.request.url.endswith('/jspdf.umd.min.js'):r.fulfill(content_type='application/javascript',body='')
        elif r.request.url.startswith(server):r.continue_()
        else:r.abort()
    page.route('**/*',route)
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK);page.add_init_script(BULK_PDF);page.add_init_script(TANKER_SCRIPT)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');window.ledgerSignedIn=true;
      const row=(id,number,party,qty,extra)=>Object.assign({id,series:'hsd',number,date:today,party,vehicle:'OD23A3710',qty:String(qty),
        rate:'99.5',item_amt:String(qty*99.5),party_amt:String(qty*99.5),roff:'0',status:'history',source:'app',bridge_state:'synced',
        created_at:new Date().toISOString()},extra||{});
      window.customerPriceParties=[{name:'SMC Power Generation Ltd'},{name:'Grk Logistics Private Limited'},{name:'Walk-in Customer'}];
      window.customerPriceVouchers=[row('v1','4358','Grk Logistics Private Limited',4000),row('v2','4359','SMC Power Generation Ltd',3000),
        row('v3','4360','Walk-in Customer',20),row('v4','4361','Grk Logistics Private Limited',1000,{bridge_state:'conflict'})];
      window.ledgerData={groups:[{code:'SMC_Bulk',title:'SMC Power — Bulk',kind:'po_units',units:['UNIT 1','UNIT 2']},
          {code:'GRK_Bulk',title:'Grk Logistics — Bulk',kind:'group',units:[]}],
        members:[{id:1,name:'SMC POWER GENERATION LTD',key:'smc',group:'SMC_Bulk',archived:false},
          {id:2,name:'GRK LOGISTICS PRIVATE LIMITED',key:'grk',group:'GRK_Bulk',archived:false}],
        pos:[{id:1,group_code:'SMC_Bulk',unit:'UNIT 2',po_no:'SMC-U2-PO',allotted:50000,seq:1}],
        bills:[{id:9,group:'SMC_Bulk',product:'HSD',date:'2026-04-02',bill_no:'600',qty:1000,customer:'SMC POWER GENERATION LTD',unit:'UNIT 2',po_mode:'auto',po_fixed:'',seq:1}]};
    })();""")
    page.goto(server+'/tally/')
    page.locator('#btnBulk').click()
    page.locator('#bkList .bk-row').first.wait_for()
    # Bulk customers only (the Ledger's bulk ledgers): no walk-in, and the one under review is left out.
    text=page.locator('#bkList').inner_text()
    assert '#4358' in text and '#4359' in text and '#4360' not in text and '#4361' not in text
    assert 'waiting for review in Tally is left out' in page.locator('#bkSource').inner_text()
    # Newest first (also the PDF's page order), each with the customer's full name.
    assert [t.split('\n')[0] for t in page.locator('.bk-row label').all_inner_texts()]==['SMC Power Generation Ltd','Grk Logistics Private Limited']
    assert page.locator('.bk-row label small').first.inner_text().startswith('#4359')
    # One customer's invoices: the filter; Select all and printing follow what is shown.
    page.locator('#bkCustomer').select_option(label='Grk Logistics Private Limited (1)')
    assert page.locator('.bk-row:visible').count()==1
    assert '1 invoice ticked' in page.locator('#bkSummary').inner_text()
    page.locator('#bkCustomer').select_option('')
    # SMC: the unit and its PO come from the Ledger; only SMC's two units are offered.
    smc=page.locator('.bk-row',has_text='#4359')
    smc.get_by_text('Bill to: SMC Power Generation LTD, UNIT II').wait_for()
    page.wait_for_function("document.getElementById('bkList').innerText.includes('P.O. SMC-U2-PO')")
    smc.get_by_role('button',name='Edit invoice 4359').click()
    options=smc.locator('select[data-f=cust] option').all_inner_texts()
    assert options==['— pick the unit —','SMC Power Generation LTD, UNIT I','SMC Power Generation LTD, UNIT II']
    assert smc.locator('select[data-f=cust]').input_value()=='SMC Power Generation LTD, UNIT II'
    assert 'without a Tanker Master customer' not in page.locator('#bkSummary').inner_text()
    # Edits are for the print only.
    smc.locator('[data-f=vehicle]').fill('od15x1111')
    smc.locator('[data-f=po]').fill('PO-TYPED')
    assert 'OD15X1111' in smc.inner_text() and 'P.O. PO-TYPED' in smc.inner_text() and 'edited' in smc.inner_text()
    assert not page.evaluate("bridgeCalls.filter(c=>/save|edit|delete/.test(c.name)).length")  # nothing saved
    # Select all / one by one.
    assert '2 invoices ticked: 4 A4 pages of tanker bills, 2 A5 pages of fuel slips' in page.locator('#bkSummary').inner_text()
    page.locator('#bkR0').uncheck()
    assert page.evaluate("document.getElementById('bkAll').indeterminate")
    assert '1 invoice ticked: 2 A4 pages of tanker bills, 1 A5 page of fuel slips' in page.locator('#bkSummary').inner_text()
    page.locator('#bkAll').check()
    # Tanker bills and fuel slips are separate files, each one paper size.
    A4,A5=[595.28,841.89],[420,595]
    page.locator('#bkBillPdf').click()
    page.wait_for_function("window.downloads.length===1")
    assert page.evaluate('downloads[0]').startswith('Tanker bills ')
    assert page.evaluate('pdfMade.sizes')==[A4,A4,A4,A4]
    assert page.evaluate('pdfMade.images.every(s=>s.startsWith("data:image/jpeg"))')
    page.locator('#bkSlipPdf').click()
    page.wait_for_function("window.downloads.length===2")
    assert page.evaluate('downloads[1]').startswith('Fuel slips ')
    assert page.evaluate('pdfMade.sizes')==[A5,A5]
    # Print goes to the browser's print at the file's own paper size.
    page.evaluate("()=>{window.print=()=>{window.printed=document.getElementById('print-style').textContent+'|'+document.querySelectorAll('#print-area .print-page').length}}")
    page.locator('#bkSlipPrint').click()
    page.wait_for_function("window.printed")
    assert page.evaluate('printed')=='@page { size: A5 portrait; margin: 0; }|2'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    page.close()


def test_smc_bill_offers_only_its_two_units(browser,server):
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(LEDGER_MOCK);page.add_init_script(TANKER_SCRIPT)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');window.ledgerSignedIn=true;
      window.customerPriceVouchers=[{id:'v1',series:'hsd',number:'901',date:today,party:'SMC Power Generation Ltd',qty:'1000',vehicle:'',
        rate:'99.5',item_amt:'99500',party_amt:'99500',roff:'0',status:'pending',source:'app',bridge_state:'unlinked',created_at:new Date().toISOString()}];
      window.ledgerData={groups:[],members:[],pos:[],bills:[]};})();""")
    page.goto(server+'/tally/')
    page.get_by_role('button',name='Create bill for voucher 901').click()
    page.wait_for_function("document.querySelectorAll('#blCustomer option').length>1")
    assert page.locator('#blCustomer option').all_inner_texts()==['— pick the unit —','SMC Power Generation LTD, UNIT I','SMC Power Generation LTD, UNIT II']
    assert 'billed unit-wise' in page.locator('#blWarn').inner_text()
    page.locator('#blCustomer').select_option('SMC Power Generation LTD, UNIT I')
    assert page.locator('#blPA1').text_content()=='Hirma,'
    assert page.locator('#blPrice').input_value()=='99.50'  # a customer change keeps the voucher's rate
    page.locator('#blProduct').select_option('Motor Spirit')
    assert page.locator('#blPrice').input_value()=='99.50'
    page.close()


def test_a_days_stock_summary_has_customer_totals_and_cards_show_full_names(browser,server):
    page=browser.new_page(viewport={'width':390,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""(()=>{const today=new Date().toLocaleDateString('en-CA');
      const row=(id,number,party,qty,extra)=>Object.assign({id,series:'hsd',number,date:today,party,vehicle:'OD23A3710',qty:String(qty),
        rate:'100',item_amt:String(qty*100),party_amt:String(qty*100),roff:'0',status:'history',source:'app',bridge_state:'synced',
        created_at:new Date().toISOString()},extra||{});
      window.customerPriceVouchers=[row('v1','101','Jay Hanuman Transport and Multipurpose Co-Operative Society Ltd',4000),
        row('v2','102','Small Buyer',20),row('v3','103','Jay Hanuman Transport and Multipurpose Co-Operative Society Ltd',1000),
        row('v4','104','Small Buyer',10),row('v5','105','Cancelled Co',500,{bridge_state:'deleted'})];
    })();""")
    page.goto(server+'/tally/')
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.locator('#ssTable button.ss-row').first.click()
    totals=page.locator('details.ss-cust')
    totals.wait_for()
    assert totals.get_attribute('open') is not None and '2 customers' in totals.locator('summary').inner_text()
    names=totals.locator('.ss-row:not(.ss-colhead):not(.ss-total) .ss-label b').all_inner_texts()
    assert names==['Jay Hanuman Transport and Multipurpose Co-Operative Society Ltd','Small Buyer']  # largest first; cancelled left out
    assert '2 vouchers' in totals.locator('.ss-row',has_text='Small Buyer').inner_text()
    assert '5,000.000' in totals.locator('.ss-row',has_text='Jay Hanuman').inner_text()
    assert '5,030.000' in totals.locator('.ss-total').inner_text()
    # Collapsed stays collapsed on this device.
    totals.locator('summary').click()
    page.wait_for_function("localStorage.getItem('vf_tally_ss_customers_open')==='0'")
    page.locator('#btnBack').click();page.locator('#ssTable button.ss-row').first.click()
    assert page.locator('details.ss-cust').get_attribute('open') is None
    # The voucher cards show the whole customer name, on its own line.
    card=page.locator('#histList .vitem',has_text='#101')
    assert 'Jay Hanuman Transport and Multipurpose Co-Operative Society Ltd' in card.locator('.vparty').inner_text()
    assert page.evaluate("[...document.querySelectorAll('.vparty')].every(e=>e.scrollWidth<=e.clientWidth+1)")
    party,amount=card.locator('.vparty').bounding_box(),card.locator('.vamt').bounding_box()
    assert amount['y']>party['y']+party['height']-1  # the amount and buttons sit below the name
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    page.close()


def test_a_days_day_book_downloads_as_tallys_excel_and_xml(browser,server,tmp_path):
    import openpyxl
    page=browser.new_page(viewport={'width':390,'height':900},accept_downloads=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script("""(()=>{
      const row=(id,series,number,party,qty,rate,party_amt,extra)=>Object.assign({id,series,number,date:'2026-10-22',party,vehicle:'OD00AA0001',
        qty:String(qty),rate:String(rate),item_amt:String(Math.round(qty*rate*100)/100),party_amt:String(party_amt),
        roff:String(Math.round((party_amt-qty*rate)*100)/100),status:'history',source:'app',bridge_state:'synced',
        created_at:'2026-10-22T0'+id.slice(1)+':00:00Z'},extra||{});
      window.customerPriceParties=[{name:'Sample Customer A Private Limited',gstin:'21ZZZZZ1000Z1Z0',reg_type:'Regular',state:'Odisha',
        place_of_supply:'Odisha',pincode:'700001',country:'India',address:['Plot 1','Demo Road'],pan:'ZZZZZ1000Z',vat_dealer_type:'Regular'}];
      window.customerPriceVouchers=[
        row('v2','ms','MS690','Sample Customer A Private Limited',200,109.01,21802),
        row('v1','hsd','4331','Sample Customer A Private Limited',12000,99.5,1194000,
          {bridge_guid:'00000000-0000-4000-8000-000000000000-0000dd53',bridge_alter:80115}),
        row('v3','hsd','4340','Walk-in Buyer',27.8,100.74,2800,{vehicle:''}),
        row('v4','hsd','4341','Gone Buyer',10,100,1000,{bridge_state:'deleted'})];
    })();""")
    page.goto(server+'/tally/')
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.get_by_role('button',name='22/10/2026',exact=False).click()
    box=page.locator('.ss-daybook')
    assert '3 vouchers' in box.inner_text() and '1 voucher deleted or changed in Tally left out' in box.inner_text()
    with page.expect_download() as d:
        box.get_by_role('button',name='Excel (.xlsx)').click()
    assert d.value.suggested_filename=='DayBook 22-10-2026.xlsx'
    xlsx=tmp_path/'d.xlsx';d.value.save_as(xlsx)
    ws=openpyxl.load_workbook(xlsx)['Sales Register']
    assert ws['A1'].value=='VRIDDHI FUELS (2026-27)' and ws['A5'].value.startswith('E-Mail') and ws['A7'].value=='For 22-Oct-26'
    assert [ws.cell(r,7).value for r in (10,11,12)]==['4331','4340','MS690']  # HSD, then MS (every product of the day)
    assert ws['H11'].value==2800 and ws['D10'].number_format=='""0.000" LTR"' and ws['A13'].value=='Total:'
    with page.expect_download() as d:
        box.get_by_role('button',name='XML (.xml)').click()
    assert d.value.suggested_filename=='DayBook 22-10-2026.xml'
    xmlf=tmp_path/'d.xml';d.value.save_as(xmlf)
    raw=xmlf.read_bytes()
    assert raw[:2]==b'\xff\xfe'
    text=raw[2:].decode('utf-16-le')
    assert '\r\n' in text and text.count('<VOUCHER ')==3
    order=[__import__('re').search(r'<VOUCHERNUMBER>(.*?)<',v).group(1) for v in text.split('<VOUCHER ')[1:]]
    assert order==['4331','MS690','4340']  # as entered, like Tally's Day Book
    first=text.split('<VOUCHER ')[1]
    assert first.startswith('REMOTEID="00000000-0000-4000-8000-000000000000-0000dd53" VCHTYPE="HSD CREDIT"')
    for want in ('<ALTERID> 80115</ALTERID>','<ADDRESS>Plot 1</ADDRESS>','<BUYERPINNUMBER>ZZZZZ1000Z</BUYERPINNUMBER>',
                 '<VATDEALERTYPE>Regular</VATDEALERTYPE>','<PARTYGSTIN>21ZZZZZ1000Z1Z0</PARTYGSTIN>'):
        assert want in first, want
    assert '<NAME>00000000-0000-4000-8000-000000000000</NAME>' in text  # the company's Tally GUID
    walkin=text.split('<VOUCHER ')[3]
    assert '<LEDGERNAME>R/off</LEDGERNAME>' in walkin and 'UDF:EIVEHNO' not in walkin and '<GUID>' not in walkin
    assert not errors, errors
    page.close()


def test_day_book_xml_with_the_bridges_tally_copies_is_tallys_file_byte_for_byte(browser,server,tmp_path):
    """The bridge keeps Tally's own copy of each voucher: its keys and the customer details Tally printed come
    from there, and its GUID gives Tally's entry order, so the download is Tally's export exactly."""
    from tally_bridge.tally import parse, object_data
    raw=(ROOT/'tests/fixtures/tally-daybook-sample.xml').read_bytes()
    copies,vouchers={},[]
    tally_order=[]
    for v in parse(raw).iter('VOUCHER'):
        o=object_data('Voucher',v); a=o['data']['app_voucher']
        copies[o['guid']]=o['data']['xml']; tally_order.append(a['number'])
        vouchers.append(dict(id='v'+a['number'],series=a['series'],number=a['number'],date=a['date'],party=a['party'],vehicle=a['vehicle'],
            qty=a['qty'],rate=a['rate'],item_amt=a['item_amt'],party_amt=a['party_amt'],roff=a['roff'],status='history',source='app',
            bridge_state='synced',bridge_guid=o['guid'],bridge_alter=o['alter_id']))
    # saved in the app in another order (vouchers renumbered in Tally): Tally's own order must still win
    for i,v in enumerate(reversed(vouchers)): v['created_at']='2026-10-22T00:00:%02dZ'%i
    page=browser.new_page(accept_downloads=True)
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK)
    page.add_init_script('window.customerPriceVouchers='+json.dumps(vouchers)+';window.bridgeVoucherXml='+json.dumps(copies)+';')
    page.goto(server+'/tally/')
    page.locator('#ssHomeTable').get_by_role('button',name='High Speed Diesel',exact=False).click()
    page.get_by_role('button',name='22/10/2026',exact=False).click()
    with page.expect_download() as d:
        page.locator('.ss-daybook').get_by_role('button',name='XML (.xml)').click()
    out=tmp_path/'d.xml';d.value.save_as(out)
    assert page.evaluate("bridgeCalls.find(c=>c.name==='tally_bridge_vouchers_xml').args.p_guids.length")==len(vouchers)
    assert out.read_bytes()==raw
    page.close()


SHEET_CUSTOMER='Sample Logistics Private Limited'
SHEET_MOCK=r"""(()=>{const make=window.__VF_TEST_SUPABASE_FACTORY;window.saves=[];
  const today=new Date().toLocaleDateString('en-CA');
  window.customerPriceParties=[{name:'Sample Logistics Private Limited',state:'Odisha'},{name:'Other Buyer',state:'Odisha'}];
  const row=(id,number,vehicle,amt,state)=>({id,series:'hsd',number,date:today,party:'Sample Logistics Private Limited',vehicle,qty:'27.8',rate:'100.74',
    item_amt:String(amt),party_amt:String(amt),roff:'0',status:'pending',source:'app',bridge_state:state,created_at:new Date().toISOString()});
  window.customerPriceVouchers=[row('v11','11','OD01A1',2800,'synced')];
  window.__VF_TEST_SUPABASE_FACTORY=()=>{const c=make(),rpc=c.rpc;
    c.channel=()=>({on(e,f,fn){window.changed=fn;return this},subscribe(){return this}});  // changed(): another device saved something
    // every call that could store something is noted: a sheet must make none
    const from=c.from;c.from=t=>window.offline?{then:(a,b)=>Promise.reject(new TypeError('Failed to fetch')).then(a,b),select(){return this},eq(){return this},order(){return this},range(){return this},limit(){return this},single(){return this}}:from.call(c,t);
    c.rpc=(name,args)=>{if(!/^tally_bridge_/.test(name)||/control/.test(name))window.saves.push(name);return rpc.call(c,name,args)};
    // Tally's bills, as the bridge brings them after the import
    window.fromTally=(...v)=>{v.forEach(([number,vehicle,party,amt,date])=>window.customerPriceVouchers.push(Object.assign(row('t'+number,number,vehicle,amt,'synced'),{party,date:date||today,source:'tally',status:'history',bridge_guid:'g'+number})));window.changed()};
    return c}})();"""


def _sheet(rows,head=('Date','Customer','Product','Vehicle No','Litres','Rate','Bill amount')):
    import io,openpyxl
    book=openpyxl.Workbook();ws=book.active;ws.append(list(head))
    for r in rows: ws.append(list(r))
    out=io.BytesIO();book.save(out)
    return dict(name='Sample bills.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=out.getvalue())


def _sheet_page(browser,server,width=390,theme='dark'):
    page=browser.new_page(viewport={'width':width,'height':900},color_scheme=theme)
    page.errors=[];page.on('pageerror',lambda e:page.errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(server) else r.abort())
    page.add_init_script(MOCK);page.add_init_script(SHEET_MOCK)
    page.goto(server+'/tally/')
    page.locator('#btnBatch').click()
    return page


@pytest.mark.parametrize('width,theme',[(390,'dark'),(1280,'light')])
def test_a_sheet_of_invoices_is_checked_numbered_and_made_into_one_file(browser,server,width,theme):
    import datetime as dt,xml.etree.ElementTree as ET
    today=dt.date.today();c=SHEET_CUSTOMER
    page=_sheet_page(browser,server,width,theme)
    page.locator('#btInput').set_input_files(_sheet([
        (today,c,'Diesel','OD01A1',27.8,100.74,2800),      # already in the app: not ticked
        (today,c,'Diesel','OD 02 B 2',27.79,100.74,2800),  # a hundredth short: 27.80 L, never a + round off
        (today,'Sample Logistics Pvt. Ltd','Diesel','OD03C3',27.8,100.74,2800),
        (today,c,'Diesel','OD04D4',28,100.74,2800),        # litres and bill disagree
        (today,'Unknown Roadways','Diesel','OD05E5',10,100.74,None),
        (None,None,None,None,None,None,None)]))
    page.locator('#btMake').wait_for()
    text=page.locator('#btReview').inner_text()
    assert '5 invoices, in the order they will be numbered' in text and '#12 to #13' in page.locator('#btSum').inner_text() and '₹5,600.00' in page.locator('#btSum').inner_text()
    assert 'but the bill amount says ₹2,800.00' in text and '“Unknown Roadways” is not in the customer list' in text and 'Already entered' in text
    assert 'round off -0.57' in page.locator('.bk-row',has_text='OD02B2').inner_text() and '27.8 L @ 100.74' in page.locator('.bk-row',has_text='OD02B2').inner_text()
    assert [b.is_checked() for b in page.locator('.bk-row input').all()]==[False,True,True,False,False]
    page.screenshot(path=f'/tmp/tally-bridge-sheet-{width}.png',full_page=True)
    # the unknown name is chosen once for all its rows; the numbers follow
    page.locator('select[data-name="Unknown Roadways"]').select_option('Other Buyer')
    assert page.locator('#btMake').inner_text()=='Download XML · 3 invoices · #12 to #14'
    assert page.locator('select[data-name]').count()==0
    page.locator('.bk-row input').nth(2).uncheck()
    assert page.locator('#btMake').inner_text()=='Download XML · 2 invoices · #12 to #13'
    asked=[];page.on('dialog',lambda d:(asked.append(d.message),d.accept()))
    with page.expect_download() as d: page.locator('#btMake').click()
    page.locator('#btDone h2').wait_for()
    name=f'Tally import {today:%d-%m-%Y} No 12 to 13.xml'
    root=ET.parse(d.value.path()).getroot()
    assert d.value.suggested_filename==name and asked==[]
    # what the bridge will read once Tally has it: exactly the bills shown
    from tally_bridge.tally import object_data
    got=[]
    for v in root.iter('VOUCHER'):
        for tag,text in (('GUID','guid-'+v.findtext('VOUCHERNUMBER')),('MASTERID','1'),('ALTERID','1')): ET.SubElement(v,tag).text=text
        a=object_data('Voucher',v)['data']['app_voucher']
        got.append((a['number'],a['date'],a['party'],a['vehicle'],*(float(a[k]) for k in ('qty','rate','item_amt','roff','party_amt'))))
    assert got==[('12',str(today),c,'OD02B2',27.8,100.74,2800.57,-0.57,2800),('13',str(today),'Other Buyer','OD05E5',10,100.74,1007.4,0,1007.4)]
    # nothing is stored or reserved in the app
    assert page.evaluate('[saves,customerPriceVouchers.length]')==[[],1]
    done=page.locator('#btDone').inner_text()
    assert name in done and 'once only' in done and '0 of 2 received from Tally' in done and done.count('Not in the app yet')==2
    page.screenshot(path=f'/tmp/tally-bridge-sheet-done-{width}.png',full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#btnBack').click();page.locator('#btnBatch').click()   # leaving and coming back keeps it
    assert 'XML ready · 2 invoices' in page.locator('#btDone h2').inner_text()
    with page.expect_download(): page.locator('#btXml').click()
    assert len(asked)==1 and 'Press OK only if it was NOT imported' in asked[0]
    # imported in Tally: the bridge brings them, one after the other
    page.evaluate("c=>fromTally(['12','OD02B2',c.toUpperCase(),2800])",c)
    page.locator('#btDone',has_text='1 of 2 received from Tally').wait_for()
    assert page.locator('#btXml').count()==0
    page.evaluate("()=>fromTally(['13','OD05E5','Other Buyer',1007.4])")
    page.locator('#btDone h2',has_text='All 2 are in Tally and in the app').wait_for()
    # the next sheet goes on from the new latest number, and knows the bills that are in
    page.locator('#btAgain').click()
    page.locator('#btInput').set_input_files(_sheet([(today,c,'Diesel','OD02B2',None,100.74,2800),(today,c,'Diesel','OD88',None,100.74,2000)]))
    page.locator('#btMake',has_text='1 invoice · #14').wait_for()
    asked.clear()
    with page.expect_download(): page.locator('#btMake').click()
    assert asked==[] and page.evaluate('saves')==[] and not page.errors,page.errors
    page.close()


def test_a_sheets_numbers_are_never_put_in_two_files_unasked(browser,server):
    import datetime as dt
    page=_sheet_page(browser,server);asked=[];answer=[False]
    page.on('dialog',lambda d:(asked.append(d.message),d.accept() if answer[0] else d.dismiss()))
    files=[];page.on('download',lambda d:files.append(d.suggested_filename))
    day=dt.date.today();one=lambda v,on=day:_sheet([(on,SHEET_CUSTOMER,'Diesel',v,27.8,100.74,2800)])
    page.locator('#btInput').set_input_files(one('OD9'));page.locator('#btMake').wait_for()
    # another bill took #12 meanwhile: no file, the new number is shown first
    page.evaluate("()=>{customerPriceVouchers.push(Object.assign({},customerPriceVouchers[0],{id:'v12',number:'12',vehicle:'ELSE'}))}")
    page.locator('#btMake').click()
    page.locator('#btMakeError',has_text='Other invoices came in meanwhile, so no file was made').wait_for()
    assert page.locator('#btMake').inner_text()=='Download XML · 1 invoice · #13' and files==[]
    with page.expect_download(): page.locator('#btMake').click()
    # the next sheet before those bills came from Tally: asked first, and Cancel makes no file
    page.locator('#btAgain').click();page.locator('#btInput').set_input_files(one('OD10'));page.locator('#btMake',has_text='#13').click()
    page.wait_for_function("()=>!document.querySelector('#btMake').disabled")
    assert len(asked)==1 and 'the same numbers in Tally twice' in asked[0] and len(files)==1 and page.locator('#btDone').is_hidden()
    answer[0]=True
    with page.expect_download(): page.locator('#btMake').click()
    # someone else's bill took the number before the import: this file must not be used
    page.evaluate("()=>fromTally(['13','OTHER','Other Buyer',500])")
    page.locator('#btDone',has_text='do not import it: upload the sheet again').wait_for()
    assert 'Another bill has this number: Other Buyer' in page.locator('#btDone').inner_text() and page.locator('#btXml').count()==0
    # older bills are not watched by the bridge: the way they come in is named
    page.locator('#btAgain').click();page.locator('#btInput').set_input_files(one('OD11',day-dt.timedelta(days=3)));page.locator('#btMake').wait_for()
    if page.locator('#btMake').is_enabled():   # not across 1 April
        with page.expect_download(): page.locator('#btMake').click()
        assert 'use Import from Tally with that day’s Day Book before the next sheet' in page.locator('#btDone').inner_text()
    assert page.evaluate('saves')==[] and not page.errors,page.errors
    page.close()


def test_no_file_is_made_when_the_latest_numbers_cannot_be_checked(browser,server):
    import datetime as dt
    page=_sheet_page(browser,server);files=[];page.on('download',lambda d:files.append(1))
    page.locator('#btInput').set_input_files(_sheet([(dt.date.today(),SHEET_CUSTOMER,'Diesel','OD9',27.8,100.74,2800)]))
    page.locator('#btMake').wait_for()
    page.evaluate('()=>{window.offline=true}')
    page.locator('#btMake').click()
    page.locator('#btMakeError',has_text='could not be checked, so no file was made').wait_for()
    assert files==[] and page.locator('#btMake').is_enabled() and not page.errors,page.errors
    page.close()


def test_the_days_file_leaves_out_what_tally_has(browser,server):
    import xml.etree.ElementTree as ET
    page=_sheet_page(browser,server);page.on('dialog',lambda d:d.accept())
    page.evaluate("()=>{customerPriceVouchers.push(Object.assign({},customerPriceVouchers[0],{id:'c',number:'14',bridge_state:'unlinked'}),Object.assign({},customerPriceVouchers[0],{id:'d',number:'15',bridge_state:'unlinked'}));customerPriceVouchers[0].bridge_guid='g1';changed()}")
    page.locator('#btnBack').click()
    page.evaluate("()=>{VFTallyBridge.active=()=>false;VFTallyBridge.assertManual=async()=>{};window.dispatchEvent(new CustomEvent('tally-bridge-status'))}")
    page.locator('#btnExport',has_text='(2)').wait_for()
    with page.expect_download() as d: page.locator('#btnExport').click()
    assert [v.findtext('VOUCHERNUMBER') for v in ET.parse(d.value.path()).getroot().iter('VOUCHER')]==['14','15']
    assert not page.errors,page.errors
    page.close()


def test_the_template_is_made_for_the_customer_and_other_files_are_refused_clearly(browser,server,tmp_path):
    import openpyxl
    page=_sheet_page(browser,server)
    page.locator('#btCustomer').select_option(SHEET_CUSTOMER)
    with page.expect_download() as d: page.locator('#btTemplate').click()
    d.value.save_as(tmp_path/'t.xlsx')
    ws=openpyxl.load_workbook(tmp_path/'t.xlsx')['Invoices']
    # laid out like the staff's own sheet; only what they type is open, on every row of the year
    assert [c.value for c in ws[1]][:8]==['Date','Vehicle','Amount','RSP','Quantity','Amount in Tally','Round off','Vehicle check']
    assert d.value.suggested_filename.startswith('Invoices Sample Logistics') and [ws['I2'].value,ws['D2'].value]==[SHEET_CUSTOMER,100.74]
    opened={c.coordinate for r in ws.iter_rows() for c in r if not c.protection.locked}
    assert opened=={f'{c}{r}' for c in 'ABCD' for r in range(2,6002)}
    assert all(w.protection.sheet for w in ws.parent) and ws.protection.selectLockedCells and ws.parent.security.lockStructure
    ws['B2']='OD23A3710';ws['C2']=2800;ws.parent.save(tmp_path/'f.xlsx')
    # an impossible vehicle number turns red, by a formula beside it
    assert ws['H2'].value.startswith('=IF($P2=""') and any('B2' in str(k.sqref) and r.formula==['$H2<>""'] for k in ws.conditional_formatting for r in k.rules)
    page.locator('#btCustomer').select_option('Other Buyer')  # the file knows its customer
    page.locator('#btInput').set_input_files(tmp_path/'f.xlsx')
    page.locator('#btMake').wait_for()
    assert page.locator('#btMake').inner_text()=='Download XML · 1 invoice · #12' and SHEET_CUSTOMER in page.locator('.bk-row').inner_text()
    page.locator('#btCancel').click()
    # with several customers their names, products and rates are open on every row as well
    page.locator('#btCustomer').select_option('')
    with page.expect_download() as d: page.locator('#btTemplate').click()
    d.value.save_as(tmp_path/'s.xlsx');ws=openpyxl.load_workbook(tmp_path/'s.xlsx')['Invoices']
    assert {c.column_letter for r in ws.iter_rows() for c in r if not c.protection.locked}==set('ABCDEF')
    # yesterday's row left in the sheet
    import datetime as dt
    page.evaluate("()=>{const d=new Date();d.setDate(d.getDate()-1);customerPriceVouchers[0].date=d.toLocaleDateString('en-CA')}")
    page.locator('#btInput').set_input_files(_sheet([(dt.date.today(),SHEET_CUSTOMER,'Diesel','OD01A1',None,100.74,2800),(dt.date.today(),SHEET_CUSTOMER,'Diesel','OD77',None,100.74,2000)]))
    page.locator('#btRepeat',has_text='1 of 2 invoices has the same vehicle and amount as an earlier day').wait_for()
    page.locator('.bk-row input').first.uncheck()
    assert page.locator('#btRepeat').inner_text()==''
    page.locator('#btCancel').click()
    for sheet,why in ((_sheet([('a','b')],('Name','Phone')),'No headings were found'),(_sheet([]),'no filled rows')):
        page.locator('#btInput').set_input_files(sheet)
        page.locator('#btError',has_text=why).wait_for()
    assert page.locator('#btReview').is_hidden() and not page.errors,page.errors
    page.close()


def test_bills_with_a_wrong_or_missing_vehicle_go_through_with_a_warning(browser,server):
    import datetime as dt
    import xml.etree.ElementTree as ET
    from tally_bridge.tally import object_data
    page=_sheet_page(browser,server);today=dt.date.today();c=SHEET_CUSTOMER
    page.locator('#btInput').set_input_files(_sheet([(today,c,'Diesel',v,None,100.74,a) for v,a in ((None,2700),('579',2500),('OD23A3710',3000),(None,2700))]))
    page.locator('#btMake').wait_for()
    rows=page.locator('.bk-row')
    assert [b.is_checked() for b in page.locator('.bk-row input').all()]==[True]*4 and page.locator('.bk-err').count()==0
    assert [rows.nth(i).locator('.bk-warn').all_inner_texts() for i in range(4)]==[['No vehicle'],['Vehicle 579: First 2 letters are not a state'],[],['No vehicle']]
    assert page.locator('#btMake').inner_text()=='Download XML · 4 invoices · #12 to #15'
    with page.expect_download() as d: page.locator('#btMake').click()
    page.locator('#btDone h2').wait_for();got=[]
    for v in ET.parse(d.value.path()).getroot().iter('VOUCHER'):
        for tag,text in (('GUID','guid-'+v.findtext('VOUCHERNUMBER')),('MASTERID','1'),('ALTERID','1')): ET.SubElement(v,tag).text=text
        a=object_data('Voucher',v)['data']['app_voucher'];got.append((a['number'],a['vehicle'],float(a['party_amt'])))
    assert got==[('12','',2700),('13','579',2500),('14','OD23A3710',3000),('15','',2700)]
    page.evaluate('([c])=>fromTally(...[["12","",2700],["13","579",2500],["14","OD23A3710",3000],["15","",2700]].map(([n,v,a])=>[n,v,c,a]))',[c])
    page.locator('#btDone',has_text='All 4 are in Tally and in the app').wait_for(timeout=20000)
    assert page.errors==[]
    page.close()

def test_the_same_file_grows_and_one_day_is_billed_at_a_time(browser,server):
    import datetime as dt,xml.etree.ElementTree as ET
    page=_sheet_page(browser,server);page.on('dialog',lambda d:d.accept())
    today=dt.date.today();day=lambda n:today-dt.timedelta(days=n);head=('Date','Vehicle','Amount','RSP','Quantity')
    page.locator('#btCustomer').select_option(SHEET_CUSTOMER)
    rows=[(day(3-i//40),f'OD{i}',3000,100.74,29.7796) for i in range(80)]            # old days
    rows+=[(day(1),'OD1',3000,100.74,29.7796),(None,'OD2',2800,None,None)]           # yesterday, not entered yet
    rows+=[(today,'OD01A1',2800,100.74,None),(None,'OD5',2000,None,None),(None,None,None,100.74,0)]  # today, begun
    page.locator('#btInput').set_input_files(_sheet(rows,head));page.locator('#btMake').wait_for()
    # yesterday's first, though today's are begun
    assert page.locator('#btDay').input_value()==str(day(1)) and page.locator('.bk-row').count()==2
    assert f'None of the 40 bills of {day(2):%d/%m/%Y} are in the app' in page.locator('#btReview').inner_text()
    page.screenshot(path='/tmp/tally-bridge-sheet-day.png',full_page=True)
    with page.expect_download() as d: page.locator('#btMake').click()
    page.locator('#btDone h2').wait_for()
    assert [(v.findtext('DATE'),v.findtext('.//ACTUALQTY').strip()) for v in ET.parse(d.value.path()).getroot().iter('VOUCHER')]==[(f'{day(1):%Y%m%d}','29.780 LTR'),(f'{day(1):%Y%m%d}','27.800 LTR')]
    # the same file again, once those came from Tally: now today's, less the one already entered
    page.evaluate("([c,y])=>fromTally(['12','OD1',c,3000,y],['13','OD2',c,2800,y])",[SHEET_CUSTOMER,str(day(1))])
    page.locator('#btDone h2',has_text='All 2 are in Tally').wait_for()
    page.locator('#btAgain').click()
    page.locator('#btInput').set_input_files(_sheet(rows,head));page.locator('#btMake').wait_for()
    assert page.locator('#btDay').input_value()==str(today)
    assert 'None of the' not in page.locator('#btReview').inner_text()
    assert [b.is_checked() for b in page.locator('.bk-row input').all()]==[False,True] and '1 invoice' in page.locator('#btMake').inner_text()
    # another day can be looked at
    page.locator('#btDay').select_option(str(day(1)))
    assert 'Already entered' in page.locator('.bk-row').first.inner_text() and page.locator('#btMake').is_disabled()
    assert not page.errors,page.errors
    page.close()


def test_a_vehicle_corrected_in_tally_only_is_asked_about_not_billed_again(browser,server):
    import datetime as dt
    page=_sheet_page(browser,server);today=dt.date.today();y=today-dt.timedelta(days=1);c=SHEET_CUSTOMER;head=('Date','Vehicle','Amount','RSP')
    page.locator('#btCustomer').select_option(c)
    page.evaluate("([c,y])=>fromTally(['12','OD23Q1008',c,3000,y],['13','OD23Q1001',c,3000,y])",[c,str(y)])
    page.wait_for_timeout(1500)                          # the list refreshes by itself
    old=[(y,'OD23Q1000',3000,100.74),(None,'OD23Q1001',3000,None)]
    page.locator('#btInput').set_input_files(_sheet(old+[(None,'OD16L4001',3000,None)],head));page.locator('#btMake').wait_for()
    assert [b.is_checked() for b in page.locator('.bk-row input').all()]==[False,False,True]
    assert page.locator('.bt-ask').inner_text()=='Row 2 of the sheet may be in Tally already, with a corrected vehicle or amount, and is not ticked. Check it below.'
    assert 'Bill #12 has the same amount for OD23Q1008' in page.locator('.bk-row').first.inner_text() and '1 invoice · #14' in page.locator('#btMake').inner_text()
    page.screenshot(path='/tmp/tally-bridge-sheet-corrected.png',full_page=True)
    page.locator('.bk-row input').first.check()          # it was another sale after all
    assert '2 invoices · #14 to #15' in page.locator('#btMake').inner_text()
    page.locator('#btCancel').click()
    # yesterday has nothing else to bill: today's rows come up, and the open question is still named
    page.locator('#btInput').set_input_files(_sheet(old+[(today,'OD16L4002',2500,None)],head));page.locator('#btMake').wait_for()
    assert page.locator('#btDay').input_value()==str(today)
    assert page.locator('.bt-ask').inner_text()==f'Row 2 of {y:%d/%m/%Y} may be in Tally already, or not billed yet. To check, choose that day above.'
    page.locator('#btDay').select_option(str(y))
    assert page.locator('.bk-row input').first.is_enabled() and not page.locator('.bk-row input').first.is_checked()
    assert not page.errors,page.errors
    page.close()


def test_a_sheet_without_the_cloud_and_an_old_trial_link(browser,server):
    import datetime as dt,xml.etree.ElementTree as ET
    # No service worker: once it runs, it fetches config.js itself, past the route below, and the real one signs in.
    page=browser.new_page(viewport={'width':390,'height':900},service_workers='block');asked=[];page.on('dialog',lambda d:(asked.append(d.message),d.accept()))
    page.route('**/*',lambda r:r.fulfill(content_type='application/javascript',body='window.VRIDDHI_TALLY_CONFIG={};') if r.request.url==server+'/tally/config.js'
        else r.continue_() if r.request.url.startswith(server) else r.abort())
    page.goto(server+'/tally/');page.evaluate("localStorage.setItem('vf_tally_trial_v1','{}')")
    # trial mode is gone: its old page says that this is the real app, and its copy is cleared
    page.goto(server+'/tally/?trial');page.locator('#btnBatch').wait_for()
    assert len(asked)==1 and 'This is the real app' in asked[0] and page.url==server+'/tally/'
    assert page.evaluate("localStorage.getItem('vf_tally_trial_v1')") is None
    page.locator('#btnBatch').click()
    party=page.locator('#btCustomer option').nth(1).inner_text();page.locator('#btCustomer').select_option(party)
    page.locator('#btInput').set_input_files(_sheet([(dt.date.today(),None,'Diesel','OD2',None,100.74,2000)]))
    page.locator('#btMake').wait_for();number=page.locator('#btMake').inner_text().split('#')[1]
    with page.expect_download() as d: page.locator('#btMake').click()
    v,=ET.parse(d.value.path()).getroot().iter('VOUCHER')
    assert (v.findtext('VOUCHERNUMBER'),v.findtext('PARTYLEDGERNAME'),v.findtext('.//ACTUALQTY').strip())==(number,party,'19.860 LTR')
    page.locator('#btDone',has_text='The bridge is off, so use Import from Tally').wait_for()
    assert len(asked)==1 and page.evaluate("(JSON.parse(localStorage.getItem('vf_tally_v1'))||{queue:[]}).queue")==[]
    page.close()
