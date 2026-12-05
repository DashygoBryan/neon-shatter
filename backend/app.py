from .config import Config
from .db import init_db
from .server import Server


def main():
    config = Config.from_env()
    init_db(config.db_path)
    with Server(config) as server:
        host, port = server.server_address
        try:
            print(f"Listening on {host}:{port}", flush=True)
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
