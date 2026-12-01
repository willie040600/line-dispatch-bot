# 測 worker 自動更新（check_update）和 launcher.py 連續當掉自動退版。不會連 Apps Script。
# 用法（在專案資料夾）：py tests\worker_update_test.py
import base64
import hashlib
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import time

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
failed = 0


def check(name, ok, detail=""):
    global failed
    print(("✔ " if ok else "✘ ") + name + (("　" + detail) if detail else ""))
    failed += not ok


def fresh_dir():
    d = tempfile.mkdtemp(prefix="worker_update_")
    shutil.copy(os.path.join(ROOT, "worker.py"), d)
    shutil.copy(os.path.join(ROOT, "launcher.py"), d)
    return d


def load_worker(d):
    spec = importlib.util.spec_from_file_location("w%d" % time.time_ns(), os.path.join(d, "worker.py"))
    w = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(w)
    return w


def sha(b):
    return hashlib.sha256(b).hexdigest()


original = open(os.path.join(ROOT, "worker.py"), "rb").read()
newcode = original + b"\n# test update\n"
offer = lambda code, s=None: {"sha": s or sha(code), "code": base64.b64encode(code).decode()}

cases = [
    ("正常更新", offer(newcode), True),
    ("已經是最新", {}, False),
    ("舊版 Apps Script（不認得 update）", {"error": "不認得的 action"}, False),
    ("校驗碼不符", offer(newcode, "0" * 64), False),
    ("新版語法錯誤", offer(b"def (:\n"), False),
]
for name, reply, expect in cases:
    d = fresh_dir()
    w = load_worker(d)
    w.call_script = lambda payload, tries=1, reply=reply: reply
    got = w.check_update()
    changed = open(os.path.join(d, "worker.py"), "rb").read() != original
    bak = os.path.exists(os.path.join(d, "worker.py.bak"))
    check(name, got == expect and changed == expect and bak == expect, "回傳 %s｜檔案有換 %s｜有備份 %s" % (got, changed, bak))

d = fresh_dir()
open(os.path.join(d, "skip_update.txt"), "w", encoding="utf-8").write(sha(newcode))
w = load_worker(d)
w.call_script = lambda payload, tries=1: offer(newcode)
check("壞版本記在 skip_update.txt → 不再更新到它", w.check_update() is False)

# launcher：新版一啟動就當掉 3 次 → 換回 .bak，記下壞版本
d = fresh_dir()
good = b"import time\nopen('good_ran.txt','w').write('ok')\ntime.sleep(30)\n"
bad = b"import sys\nsys.exit(1)\n"
open(os.path.join(d, "worker.py.bak"), "wb").write(good)
open(os.path.join(d, "worker.py"), "wb").write(bad)
p = subprocess.Popen([sys.executable, os.path.join(d, "launcher.py")], cwd=d,
                     env=dict(os.environ, LAUNCHER_RESTART_SECONDS="1"))
time.sleep(8)
subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True)
restored = open(os.path.join(d, "worker.py"), "rb").read() == good
skip_path = os.path.join(d, "skip_update.txt")
skipped = os.path.exists(skip_path) and open(skip_path, encoding="utf-8").read().strip() == sha(bad)
ran = os.path.exists(os.path.join(d, "good_ran.txt"))
check("launcher：新版連續當掉 3 次 → 換回舊版並記下壞版本", restored and skipped and ran,
      "換回 %s｜記下 %s｜舊版有跑 %s" % (restored, skipped, ran))

print("\n%d 項失敗" % failed if failed else "\n全部通過")
sys.exit(1 if failed else 0)
