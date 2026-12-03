"""Small checks used by convert-video.sh. Every manifest value is validated before the shell uses it."""
import datetime, json, re, sys

def bad(why):
    sys.exit("manifest refused: " + why)

def manifest(path):
    m = json.load(open(path))
    i = str(m.get("id", "")); ext = str(m.get("ext", "")).lower(); fd = str(m.get("filmed", ""))
    if not re.fullmatch(r"[a-z0-9]{6,32}", i): bad("id")
    if ext not in ("mp4", "mov", "m4v"): bad("ext")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", fd): bad("filmed")
    try: datetime.date.fromisoformat(fd)
    except ValueError: bad("filmed")
    parts, size = m.get("parts"), m.get("size")
    if not (isinstance(parts, int) and not isinstance(parts, bool) and 1 <= parts <= 40): bad("parts")
    if not (isinstance(size, int) and not isinstance(size, bool) and 0 < size <= 600 * 1024 * 1024): bad("size")
    print(f"ID={i}; EXT={ext}; FILMED={fd}; PARTS={parts}; SIZE={size}")

def old_file(path):
    try: f = json.load(open(path)).get("file", "")
    except Exception: f = ""
    print(f if re.fullmatch(r"videos/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(mp4|mov|m4v)", f) else "")

def write_json(path, file, filmed, vid):
    with open(path, "w") as fh:
        json.dump({"id": vid, "file": file, "filmed": filmed,
                   "uploaded": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}, fh, indent=2)
        fh.write("\n")

if __name__ == "__main__":
    cmd, args = sys.argv[1], sys.argv[2:]
    {"manifest": manifest, "old": old_file, "write": write_json}[cmd](*args)
