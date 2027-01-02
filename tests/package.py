"""Check the actual deliverable, including byte-for-byte offline assets."""
from pathlib import Path
from zipfile import ZipFile
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets'
apk = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'build/PawPrint-P1-v1.6.1.apk'
badging = subprocess.check_output(['aapt2', 'dump', 'badging', str(apk)], text=True)
assert "package: name='net.pawprint.p1' versionCode='13' versionName='1.6.1'" in badging, badging[:200]
assert 'application-debuggable' not in badging
with ZipFile(apk) as z:
    assert z.testzip() is None
    names = set(z.namelist())
    assert {'AndroidManifest.xml', 'classes.dex', 'resources.arsc', 'assets/index.html'} <= names
    assert not any(n.lower().endswith(('.jks', '.p12', '.pass', '.key', '.jar', '.env')) for n in names)
    files = [p for p in assets.rglob('*') if p.is_file()]
    for p in files:
        assert z.read('assets/' + p.relative_to(assets).as_posix()) == p.read_bytes(), p
    dex = z.read('classes.dex')
    for symbol in (b'Lnet/pawprint/p1/MainActivity;', b'Lnet/pawprint/p1/P1Printer;',
                   b'Lcom/dothantech/lpapi/LPAPI;', b'printBitmap', b'PawAndroid',
                   b'Lnet/pawprint/p1/CalibrationPhoto;', b'pickCalibration', b'calibrationPhoto',
                   b'pickArtwork', b'artwork', b'shelfGet', b'shelfPut', b'shelfRemove',
                   b'P1Printer', b'PrinterBattery', b'AiStore', b'AiRelay', b'aiAsk', b'aiCancel', b'aiConfig',
                   b'AiResponse', b'aiDelta', b'aiPicture', b'aiDocument', b'aiExport', b'UpdateFiles',
                   b'AiSearch', b'AiProfiles', b'aiSelect', b'aiSource', b'upgradeAi', b'aiUpgradePending', b'finishUpgrade', b'previousBuild',
                   b'Lnet/pawprint/p1/AiVaultUpgrade;', b'VAULT_DEFERRED', b'diagnostic', b'verificationPrint',
                   b'Lnet/pawprint/p1/AiDocument;', b'Lnet/pawprint/p1/AiPdf;',
                   b'Lnet/pawprint/p1/McpBridge;', b'Lnet/pawprint/p1/McpServer;', b'Lnet/pawprint/p1/McpCalls;',
                   b'mcpStart', b'mcpStop', b'mcpRotate', b'mcpToken', b'mcpValid', b'mcpAlive', b'mcpReply', b'mcpForeground',
                   b'importTemplate', b'exportTemplate', b'checkUpdates', b'openVersions',
                   b'pickGap', b'gapPhoto', b'downloadUpdate', b'cancelUpdate', b'installUpdate',
                   b'getPackageArchiveInfo', b'canRequestPackageInstalls', b'getApkContentsSigners',
                   b'Lnet/pawprint/p1/UpdateFileProvider;', b'application/vnd.android.package-archive',
                   b'https://api.github.com/repos/xiangan666/pawprint-p1/releases'):
        assert symbol in dex, symbol
    manifest = z.read('AndroidManifest.xml')
    encodings = ['utf-16-le', 'utf-8']
    assert any('android.permission.INTERNET'.encode(e) in manifest for e in encodings)
    assert any('android.permission.REQUEST_INSTALL_PACKAGES'.encode(e) in manifest for e in encodings)
    assert any('net.pawprint.p1.updates'.encode(e) in manifest for e in encodings)
    for old in ('com.termux', 'UbuntuBridge', 'UbuntuCommand', 'ubuntuResult', 'ubuntuStatus'):
        assert all(old.encode(e) not in manifest for e in encodings), old
        assert all(old.encode() not in z.read(n) for n in names if n.endswith('.dex')), old
    assert 'assets/ubuntu.js' not in names
    assert {'assets/gap.js', 'assets/gap-panel.js'} <= names
    for asset in ('boards.js','queue.css','queue.js','workspace.css','chat.js','ai-panel.js','ai-ops.js','studio-ai.js',
                  'assistant.css','chat-format.js','chat-memory.js','ai-studio.js','orbit.svg',
                  'control.css','chat-tools.js','upgrade.js','mcp.js','mcp-tools.js','borders.js'):
        assert 'assets/'+asset in names and asset.encode() in z.read('assets/index.html')
    assert b"connect-src 'none'" in z.read('assets/index.html')
    for encoding in encodings:
        for perm in ['READ_EXTERNAL_STORAGE','WRITE_EXTERNAL_STORAGE','READ_MEDIA_IMAGES','CAMERA','INSTALL_PACKAGES','SYSTEM_ALERT_WINDOW']:
            assert ('android.permission.'+perm).encode(encoding) not in manifest
    assert b'v1.6.1' in z.read('assets/index.html') and b'1.6.1' in dex
    print(f'APK v1.6.1 (13): {len(files)} identical assets, LPAPI, AI relay, MCP, no camera/media/overlay/silent install permissions.')
