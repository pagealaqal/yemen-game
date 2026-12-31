#!/usr/bin/env python3
"""SANAA-005 — خادم محلي بسيط لحزمة تجربة المدينة (بدون أي اعتماديات).

الاستخدام:
    python3 serve.py            # المنفذ 8000
    python3 serve.py 9000       # منفذ مخصص

ثم افتح على الجهاز/الهاتف (نفس شبكة الواي فاي):
    http://<عنوان-الجهاز>:8000/
أو محليًا: http://127.0.0.1:8000/
"""
import http.server
import os
import socket
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[SANAA-005] " + (fmt % args) + "\n")


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


def main():
    srv = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    ip = lan_ip()
    print("SANAA-005 city integration — serving:", ROOT)
    print(f"  local : http://127.0.0.1:{PORT}/")
    if ip:
        print(f"  phone : http://{ip}:{PORT}/   (same Wi-Fi)")
    print("Ctrl+C to stop.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
