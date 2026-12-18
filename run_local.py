#!/usr/bin/env python3
"""
Local HTTP server for Heightmap & Terrain Generator.
Opens the browser to http://127.0.0.1:8080/ (configurable via PORT env var).
"""
import http.server
import os
import socketserver
import threading
import webbrowser

PORT = int(os.environ.get("PORT", "8080"))

os.chdir(os.path.dirname(os.path.abspath(__file__)))


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def open_browser():
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Opening browser: {url}")
    webbrowser.open(url)


if __name__ == "__main__":
    with ReusableTCPServer(("127.0.0.1", PORT), QuietHandler) as httpd:
        print(f"Heightmap & Terrain Generator running at http://127.0.0.1:{PORT}/")
        print("Press Ctrl+C to stop.")
        threading.Timer(0.8, open_browser).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")
