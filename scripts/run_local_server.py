import os
import socket
import sys
import uvicorn
from pathlib import Path

# Add project root to sys.path and normalize working directory for .env / relative DB paths
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
os.chdir(PROJECT_ROOT)

for _stream_name in ("stdout", "stderr"):
    _stream = getattr(sys, _stream_name, None)
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

def get_local_ip():
    """Retrieve local network Wi-Fi / Ethernet IPv4 address."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # doesn't even have to be reachable
        s.connect(('10.255.255.255', 1))
        IP = s.getsockname()[0]
    except Exception:
        IP = '127.0.0.1'
    finally:
        s.close()
    return IP

def main():
    local_ip = get_local_ip()
    port = 8000
    print("\n" + "="*70)
    print("  SMART HOTEL SYSTEM ON-PREMISES SERVER")
    print("="*70)
    print(f"  Local Machine Host:    http://127.0.0.1:{port}")
    print(f"  Mobile Wi-Fi IP:       http://{local_ip}:{port}")
    print(f"  Mobile WebSocket URL:  ws://{local_ip}:{port}/ws")
    print(f"  API Documentation:     http://{local_ip}:{port}/docs")
    print("="*70)
    print(f"  * Mobile App Settings: Enter '{local_ip}' as Local Server IP")
    print("  * Windows Firewall: Allow TCP port 8000 (Private) if mobile devices cannot reach the server")
    print("="*70 + "\n")

    uvicorn.run("backend.app.main:app", host="0.0.0.0", port=port, reload=True)

if __name__ == "__main__":
    main()
