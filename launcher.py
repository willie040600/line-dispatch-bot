# launcher.py：Windows 排程工作執行的是這支，由它負責跑 worker.py
#   worker 剛更新完（結束代碼 3）→ 馬上重開
#   worker 當掉 → 1 分鐘後重開
#   新版 worker 一啟動就連續當掉 3 次 → 換回 worker.py.bak（舊版），並記下壞版本，之後不再更新到它
# 這支刻意寫得很短、不會自動更新；要改它就重新跑一次安裝程式。
import hashlib
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
WORKER = os.path.join(HERE, "worker.py")
BACKUP = WORKER + ".bak"
SKIP = os.path.join(HERE, "skip_update.txt")
LOG = os.path.join(HERE, "worker.log")
UPDATED_EXIT_CODE = 3
RESTART_SECONDS = int(os.environ.get("LAUNCHER_RESTART_SECONDS", "60"))   # 測試時可以調短


def log(msg):
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(time.strftime("%m/%d %H:%M") + " [launcher] " + msg + "\n")


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


quick_crashes = 0
while True:
    start = time.time()
    code = subprocess.call([sys.executable, WORKER], cwd=HERE)
    if code == UPDATED_EXIT_CODE:
        quick_crashes = 0
        continue
    quick_crashes = quick_crashes + 1 if time.time() - start < 120 else 0
    log("worker 結束（代碼 %s），1 分鐘後重開" % code)
    if quick_crashes >= 3 and os.path.exists(BACKUP):
        bad = sha(WORKER)
        with open(SKIP, "w", encoding="utf-8") as f:
            f.write(bad)
        shutil.copyfile(BACKUP, WORKER)
        os.remove(BACKUP)
        log("新版 worker（%s）一直當掉，已換回舊版，之後不會再更新到這一版" % bad[:8])
        quick_crashes = 0
    time.sleep(RESTART_SECONDS)
