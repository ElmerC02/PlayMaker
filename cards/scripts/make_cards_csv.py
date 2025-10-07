#!/usr/bin/env python3
import csv
import json
import os
import re
import sys
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.error import URLError, HTTPError

# ----------------------------
# Path anchors (SCRIPT-BASED)
# ----------------------------
# This script lives at: <repo>/cards/scripts/make_cards_csv.py
SCRIPT_FILE = Path(__file__).resolve()
SCRIPTS_DIR = SCRIPT_FILE.parent              # .../cards/scripts
CARDS_DIR   = SCRIPTS_DIR.parent              # .../cards
REPO_ROOT   = CARDS_DIR.parent                # <repo>
PUBLIC_DIR  = (REPO_ROOT / "public").resolve()

# Assets:
IMAGES_DIR = (PUBLIC_DIR / "assets" / "img" / "Base")   # player images
LOGOS_SCAN_DIR = (PUBLIC_DIR / "assets" / "img")        # logos anywhere under here
OUTPUT_CSV = (CARDS_DIR / "players.csv")                # CSV goes inside /cards

# Proxy to enrich teams (optional but recommended)
PROXY_BASE = os.environ.get("PROXY_BASE", "https://proxy.eocyber.net")

# Allowed logo extensions
LOGO_EXTS = {".svg", ".png", ".webp", ".jpg", ".jpeg"}

# Known NBA team abbreviations
KNOWN_ABBRS = {
    "ATL","BOS","BKN","CHA","CHI","CLE","DAL","DEN","DET","GSW",
    "HOU","IND","LAC","LAL","MEM","MIA","MIL","MIN","NOP","NYK",
    "OKC","ORL","PHI","PHX","PHO","POR","SAC","SAS","TOR","UTA","WAS","NY"
}

# Aliases
ALIAS_ABBR = {
    "PHO": "PHX",
    "NO":  "NOP",
    "NY":  "NYK",
    "GS":  "GSW",
    "PHX": "PHX",
}

# Full name -> abbr (for logo matching by filename)
FULLNAME_TO_ABBR = {
    "atlantahawks": "ATL",
    "bostonceltics": "BOS",
    "brooklynnets": "BKN",
    "charlottehornets": "CHA",
    "chicagobulls": "CHI",
    "clevelandcavaliers": "CLE",
    "dallasmavericks": "DAL",
    "denvernuggets": "DEN",
    "detroitpistons": "DET",
    "goldenstatewarriors": "GSW",
    "houstonrockets": "HOU",
    "indianapacers": "IND",
    "losangelesclippers": "LAC",
    "losangeleslakers": "LAL",
    "memphisgrizzlies": "MEM",
    "miamiheat": "MIA",
    "milwaukeebucks": "MIL",
    "minnesotatimberwolves": "MIN",
    "neworleanspelicans": "NOP",
    "newyorkknicks": "NYK",
    "oklahomacitythunder": "OKC",
    "orlandomagic": "ORL",
    "philadelphia76ers": "PHI",
    "phoenixsuns": "PHX",
    "portlandtrailblazers": "POR",
    "sacramentokings": "SAC",
    "sanantoniospurs": "SAS",
    "torontoraptors": "TOR",
    "utahjazz": "UTA",
    "washingtonwizards": "WAS",
}

def norm(s: str) -> str:
    """Normalize string for matching: lowercase, remove non-alphanumerics."""
    return re.sub(r'[^a-z0-9]+', '', str(s).lower())

def clean_display_name(basename: str) -> (str, bool):
    """
    From an image base filename (without extension), remove rookie suffix.
    Remove periods from initials. Return (display_name, is_rookie).
    """
    s = basename.strip()
    is_rookie = False
    if re.search(r'\s-\sR$', s, flags=re.IGNORECASE):
        s = re.sub(r'\s-\sR$', '', s, flags=re.IGNORECASE)
        is_rookie = True
    s = s.replace('.', '')                          # "A.J. Green" -> "AJ Green"
    s = re.sub(r'\s+', ' ', s).strip()
    return s, is_rookie

def rel_to_cards(p: Path) -> str:
    """Return path relative to the CARDS_DIR (for CSV)."""
    try:
        return str(p.relative_to(CARDS_DIR))
    except ValueError:
        return os.path.relpath(p, CARDS_DIR)

def fetch_json(url: str):
    try:
        req = Request(url, headers={"User-Agent": "cards-script/1.0"})
        with urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as e:
        print(f"[warn] HTTP {e.code} for {url}", file=sys.stderr)
    except URLError as e:
        print(f"[warn] URL error {e.reason} for {url}", file=sys.stderr)
    except Exception as e:
        print(f"[warn] fetch_json failed: {e}", file=sys.stderr)
    return None

def load_roster_index():
    url = f"{PROXY_BASE}/players"
    data = fetch_json(url)
    if not isinstance(data, list):
        print("[warn] Proxy roster index failed; team names may be missing", file=sys.stderr)
        return []
    return data

def build_player_team_map(roster_index):
    """Build { normalized_full_name -> team_abbr } from roster index."""
    m = {}
    for p in roster_index:
        first = (p.get("FirstName") or p.get("first_name") or "").strip()
        last  = (p.get("LastName")  or p.get("last_name")  or "").strip()
        team  = (p.get("Team")      or p.get("team")       or "").strip().upper()
        if not first or not last or not team:
            continue
        key = norm(f"{first} {last}")
        m[key] = team
    return m

def scan_logo_files() -> dict:
    """Scan LOGOS_SCAN_DIR recursively and build key -> Path index for logos."""
    if not LOGOS_SCAN_DIR.exists():
        print(f"[warn] Logos folder not found: {LOGOS_SCAN_DIR}", file=sys.stderr)
        return {}

    key_to_path = {}

    def reg(k, p):
        if k and k not in key_to_path:
            key_to_path[k] = p

    for p in LOGOS_SCAN_DIR.rglob("*"):
        if not p.is_file():
            continue
        if p.suffix.lower() not in LOGO_EXTS:
            continue

        stem = p.stem.strip()
        nstem = norm(stem)
        reg(nstem, p)

        upper_stem = stem.upper()
        if upper_stem in KNOWN_ABBRS:
            abbr = ALIAS_ABBR.get(upper_stem, upper_stem)
            reg(abbr.lower(), p)
            reg(abbr, p)

        abbr_guess = FULLNAME_TO_ABBR.get(nstem, None)
        if abbr_guess:
            reg(abbr_guess.lower(), p)
            reg(abbr_guess, p)

    return key_to_path

def choose_logo_for_team(team_abbr: str, team_fullname: str, logo_index: dict) -> Path | None:
    """Best-effort match for logo given team abbr/full name."""
    if not logo_index:
        return None

    abbr = ALIAS_ABBR.get(team_abbr, team_abbr)
    if abbr:
        for k in (abbr, abbr.lower(), norm(abbr)):
            p = logo_index.get(k)
            if p:
                return p

    full_norm = norm(team_fullname)
    if full_norm:
        p = logo_index.get(full_norm)
        if p:
            return p
        ab_from_full = FULLNAME_TO_ABBR.get(full_norm)
        if ab_from_full:
            for k in (ab_from_full, ab_from_full.lower(), norm(ab_from_full)):
                p = logo_index.get(k)
                if p:
                    return p

    parts = re.split(r'\s+', team_fullname.strip())
    if len(parts) >= 1:
        mascot = parts[-1]
        mascot_norm = norm(mascot)
        p = logo_index.get(mascot_norm)
        if p:
            return p

    return None

def main():
    print(f"[info] Repo root:     {REPO_ROOT}")
    print(f"[info] Images folder: {IMAGES_DIR}")
    print(f"[info] Logos folder:  {LOGOS_SCAN_DIR}")
    print(f"[info] Output CSV:    {OUTPUT_CSV}")
    print(f"[info] Proxy base:    {PROXY_BASE}")

    if not IMAGES_DIR.exists():
        print(f"[error] Images folder not found: {IMAGES_DIR}")
        sys.exit(1)

    roster_index = load_roster_index()
    print(f"[info] Loaded {len(roster_index)} players from proxy roster index")

    name_to_team = build_player_team_map(roster_index)

    abbr_to_full = {}
    for p in roster_index:
        ab = (p.get("Team") or "").strip().upper()
        full = (p.get("TeamName") or p.get("TeamFullName") or p.get("FullTeamName") or "").strip()
        if ab and full and ab not in abbr_to_full:
            abbr_to_full[ab] = full

    logo_index = scan_logo_files()
    print(f"[info] Indexed {len(logo_index)} logo keys")

    rows = []
    for img in sorted(IMAGES_DIR.glob("*")):
        if not img.is_file():
            continue
        if img.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue

        base = img.stem
        display_name, is_rookie = clean_display_name(base)

        team_abbr = name_to_team.get(norm(display_name), "")
        team_full = abbr_to_full.get(team_abbr, "")

        logo_path = None
        if team_abbr or team_full:
            lp = choose_logo_for_team(team_abbr, team_full, logo_index)
            if lp:
                logo_path = rel_to_cards(lp)

        row = [
            rel_to_cards(img),              # image_file (relative to /cards)
            display_name,                   # name_text
            team_full or team_abbr,         # team_text (prefer full)
            logo_path or "",                # logo_file (relative to /cards)
            "true" if is_rookie else "false",  # is_rookie
        ]
        rows.append(row)

    OUTPUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["image_file", "name_text", "team_text", "logo_file", "is_rookie"])
        w.writerows(rows)

    print(f"[done] Wrote {len(rows)} rows → {OUTPUT_CSV}")

if __name__ == "__main__":
    main()


## python3 cards/scripts/make_cards_csv.py
