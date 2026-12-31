"""Serve only the local station bulletin. No filesystem or external network access."""
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer


class Bulletin(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/bulletin":
            self.send_error(404)
            return
        now = datetime.now().strftime("%H:%M:%S")
        data = f"All platforms open. Next departure from platform 3.\nUpdated at {now}.".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 18765), Bulletin) as server:
        server.serve_forever()
