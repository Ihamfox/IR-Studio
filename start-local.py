#!/usr/bin/env python3
"""Serve the bundled static dashboard on loopback, without dependencies."""

from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys


class LocalHandler(SimpleHTTPRequestHandler):
    """Keep local development fresh and permit first-party serial access."""

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        self.send_header("Permissions-Policy", "serial=(self)")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Lancer IR Studio sur ce PC (http://localhost:8000)."
    )
    parser.add_argument("--port", type=int, default=8000, help="Port local (défaut : 8000)")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Le port doit être compris entre 1 et 65535.")

    site = Path(__file__).resolve().parent / "site"
    if not (site / "index.html").is_file():
        print("Erreur : site/index.html est introuvable. Décompressez le projet complet.", file=sys.stderr)
        return 1

    # Explicit MIME type avoids host-specific mappings that reject ES modules.
    LocalHandler.extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".json": "application/json; charset=utf-8",
    }
    handler = partial(LocalHandler, directory=str(site))
    try:
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"IR Studio : http://localhost:{args.port}")
            print("Serveur limité à ce PC. Arrêt : Ctrl+C.")
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                print("\nServeur arrêté.")
    except OSError as error:
        print(f"Impossible de démarrer le serveur : {error}", file=sys.stderr)
        print("Essayez un autre port : python start-local.py --port 8080", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
