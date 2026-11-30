"""Keep the local acceptance fixture and spawned Python worker offline."""
import ipaddress
import sys


def restrict_network(event, args):
    if event not in {"socket.connect", "socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyname_ex"}:
        return
    host = args[1][0] if event == "socket.connect" and isinstance(args[1], tuple) else args[0]
    if host == "localhost":
        return
    try:
        if ipaddress.ip_address(host).is_loopback:
            return
    except (ValueError, TypeError):
        pass
    raise RuntimeError("Non-loopback network blocked in synthetic acceptance")


sys.addaudithook(restrict_network)
