"""Check the actual deliverable, including byte-for-byte offline assets."""
from pathlib import Path
from zipfile import ZipFile
import sys

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets'
apk = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'build/PawPrint-P1-v1.2.0.apk'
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
                   b'importTemplate', b'exportTemplate', b'checkUpdates', b'openVersions',
                   b'https://api.github.com/repos/xiangan666/pawprint-p1/tags'):
        assert symbol in dex, symbol
    manifest = z.read('AndroidManifest.xml')
    encodings = ['utf-16-le', 'utf-8']
    assert any('android.permission.INTERNET'.encode(e) in manifest for e in encodings)
    assert b"connect-src 'none'" in z.read('assets/index.html')
    for encoding in encodings:
        for perm in ['READ_EXTERNAL_STORAGE','WRITE_EXTERNAL_STORAGE','READ_MEDIA_IMAGES','CAMERA','REQUEST_INSTALL_PACKAGES']:
            assert ('android.permission.'+perm).encode(encoding) not in manifest
    print(f'APK: {len(files)} assets identical to source, LPAPI + native tag check, no camera/media/install permissions.')
