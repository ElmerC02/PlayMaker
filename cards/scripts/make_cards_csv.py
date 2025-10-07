#!/usr/bin/env python3
import csv
import json
import os
import re
import sys
import unicodedata
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.error import URLError, HTTPError

# ----------------------------
# Config (paths relative to this script's working dir = cards/)
# ----------------------------
REPO_ROOT = Path.cwd()                      # e.g., D:/PlayMaker/cards
PUBLIC_DIR = (REPO_ROOT / "../public").resolve()
IMAGES_DIR = (PUBLIC_DIR / "assets" / "img" / "Base")   # player images
LOGOS_SCAN_DIR = (PUBLIC_DIR / "assets" / "img")        # logos live here (any names, any subfolders)
OUTPUT_CSV = (REPO_ROOT / "players.csv")

# Proxy to enrich teams (optional but recommended)
PROXY_BASE = os.environ.get("PROXY_BASE", "https://proxy.eocyber.net")

# Allowed logo extensions
LOGO_EXTS = {".svg", ".png", ".webp", ".jpg", ".jpeg"}

# Known NBA team abbreviations (for quick sanity)
KNOWN_ABBRS = {
    "ATL","BOS","BKN","CHA","CHI","CLE","DAL","DEN","DET","GSW",
    "HOU","IND","LAC","LAL","MEM","MIA","MIL","MIN","NOP","NYK",
    "OKC","ORL","PHI","PHX","PHO","POR","SAC","SAS","TOR","UTA","WAS","NY"
}

# Aliases and normalizers for team codes/names
ALIAS_ABBR = {
    "PHO": "PHX",
    "NO":  "NOP",
    "NY":  "NYK",
    "GS":  "GSW",
    "PHX": "PHX",
}

# Full name -> abbr overrides (helpful if your logo filenames use full names)
FULLNAME_TO_ABBR = {
    "ATLANTAHawks".lower(): "ATL",
    "BOSTONCeltics".lower(): "BOS",
    "BROOKLYNNets".lower(): "BKN",
    "CHARLOTTEHornets".lower(): "CHA",
    "CHICAGOBulls".lower(): "CHI",
    "CLEVELANDCavaliers".lower(): "CLE",
    "DALLASMavericks".lower(): "DAL",
    "DENVERNuggets".lower(): "DEN",
    "DETROITPistons".lower(): "DET",
    "GOLDENSTATEWarriors".lower(): "GSW",
    "HOUSTONRockets".lower(): "HOU",
    "INDIANAPacers".lower(): "IND",
    "LOSANGELESClippers".lower(): "LAC",
    "LOSANGELESLakers".lower(): "LAL",
    "MEMPHISGrizzlies".lower(): "MEM",
    "MIAMIHeat".lower(): "MIA",
    "MILWAUKEEBucks".lower(): "MIL",
    "MINNESOTATimberwolves".lower(): "MIN",
    "NEWORLEANSPelicans".lower(): "NOP",
    "NEWYORKKnicks".lower(): "NYK",
    "OKLAHOMACITYThunder".lower(): "OKC",
    "ORLANDOMagic".lower(): "ORL",
    "PHILADELPHIA76ers".lower(): "PHI",
    "PHOENIXSuns".lower(): "PHX",
    "PORTLANDTrailBlazers".lower(): "POR",
    "SACRAMENTOKings".lower(): "SAC",
    "SANANTONIOSpurs".lower(): "SAS",
    "TORONTORaptors".lower(): "TOR",
    "UTAHJazz".lower(): "UTA",
    "WASHINGTONWizards".lower(): "WAS",
}

# Common nickname <-> formal mapping (lowercased keys)
# (add more as you encounter misses)
NICKNAME_TO_FORMAL = {
    "cam": ["cameron"],
    "mike": ["michael"],
    "tony": ["anthony"],
    "ant": ["anthony", "anton"],
    "aj": ["anthony jr", "aj"],  # leave aj as-is too
    "tj": ["tj"],  # many T.J. keep as TJ (we already strip dots)
    "cj": ["cj"],
    "pj": ["pj"],
    "rj": ["rj"],
    "jp": ["jordan poole","jp"],  # example of specific known alias
    "nick": ["nicholas"],
    "kyrie": ["kyrie"],  # example identity (no change)
    "kris": ["kristopher","christopher"],  # some go by Kris/Chris
    "chris": ["christopher"],
    "brad": ["bradley"],
    "rick": ["richard"],
    "rob": ["robert","robbie","bob"],
    "bob": ["robert"],
    "al": ["alan","allan","albert","al"],
    "tre": ["trevon","trey","tre"],
    "jrue": ["jrue"],  # identity
    "pat": ["patrick"],
    "steve": ["steven","stephen"],
    "steph": ["stephen"],
    "jon": ["jonathan"],
    "john": ["johnathan","john"],
    "zac": ["zach","zachary"],
    "zach": ["zachary"],
    "ben": ["benjamin","ben"],
    "josh": ["joshua"],
    "sam": ["samuel"],
    "bronny james": ["lebron james jr","lebron james jr."],
    "GG Jackson": ["GG Jackson II", "G.G. Jackson", "G.G. Jackson II"],
    "Xavier Tillman, Sr": ["Xavier Tillman Sr", "Xavier Tillman"],
}

def strip_diacritics(s: str) -> str:
    """
    Remove diacritics (accents) so 'Sarić' -> 'Saric'
    """
    if not isinstance(s, str):
        s = str(s or "")
    nfkd = unicodedata.normalize("NFKD", s)
    return "".join([c for c in nfkd if not unicodedata.combining(c)])

def norm(s: str) -> str:
    """Normalize for matching: strip diacritics, lowercase, remove non-alphanumerics."""
    s = strip_diacritics(s)
    return re.sub(r'[^a-z0-9]+', '', s.lower())

def clean_display_name(basename: str) -> (str, bool):
    """
    From an image base filename (without extension), remove rookie suffix.
    Remove periods from initials. Return (display_name, is_rookie).
    """
    s = basename.strip()
    is_rookie = False
    # Rookie marker " - R" anywhere at end
    if re.search(r'\s-\sR$', s, flags=re.IGNORECASE):
        s = re.sub(r'\s-\sR$', '', s, flags=re.IGNORECASE)
        is_rookie = True
    # Remove periods in names like "A.J." -> "AJ"
    s = s.replace('.', '')
    # Collapse multiple spaces
    s = re.sub(r'\s+', ' ', s).strip()
    return s, is_rookie

def rel_to_cards(p: Path) -> str:
    """Return path relative to cards/ folder for CSV."""
    try:
        return str(p.relative_to(REPO_ROOT))
    except ValueError:
        return os.path.relpath(p, REPO_ROOT)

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

def tokenize_name(s: str):
    s = strip_diacritics(s).replace('.', ' ')
    s = re.sub(r"['’]", '', s)   # drop apostrophes
    tokens = [t for t in re.split(r'\s+', s.strip()) if t]
    return tokens

def nickname_variants(first: str):
    """
    Given a first name, return set of variants including nickname/formal.
    """
    out = set()
    f = strip_diacritics(first).lower()
    out.add(f)
    if f in NICKNAME_TO_FORMAL:
        for formal in NICKNAME_TO_FORMAL[f]:
            out.add(formal.lower())
    # reverse: if the given is formal, include common nickname key that maps to it
    for nick, formals in NICKNAME_TO_FORMAL.items():
        if f in [strip_diacritics(x).lower() for x in formals]:
            out.add(nick)
    return out

def build_player_team_map(roster_index):
    """
    Build a rich index:
      key -> team_abbr
      where key can be:
        - norm("first last")
        - norm("preferredname last") if present
        - norm("firstinitial last")
        - nickname variants ("cam" <-> "cameron")
        - hyphen/apostrophe removed variants
    """
    m = {}

    for p in roster_index:
        first = (p.get("FirstName") or p.get("first_name") or "").strip()
        last  = (p.get("LastName")  or p.get("last_name")  or "").strip()
        pref  = (p.get("PreferredName") or p.get("preferred_name") or "").strip()
        team  = (p.get("Team")      or p.get("team")       or "").strip().upper()
        if not first or not last or not team:
            continue

        # full name
        full = f"{first} {last}"
        m[norm(full)] = team

        # preferred + last
        if pref:
            m[norm(f"{pref} {last}")] = team

        # first initial + last
        m[norm(f"{first[:1]} {last}")] = team

        # nickname/formal variants
        for v in nickname_variants(first):
            m[norm(f"{v} {last}")] = team

        # also add versions with hyphenated or apostrophe last names flattened already via norm()
        # (norm() handles it)

    return m

def scan_logo_files() -> dict:
    """
    Scan LOGOS_SCAN_DIR recursively and build a lookup of possible keys -> logo path.
    """
    if not LOGOS_SCAN_DIR.exists():
        print(f"[warn] Logos folder not found: {LOGOS_SCAN_DIR}", file=sys.stderr)
        return {}

    key_to_path = {}

    def reg(k, p):
        if not k:
            return
        if k not in key_to_path:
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

    # Build team name helpers
    name_to_team = build_player_team_map(roster_index)
    abbr_to_full = {}
    # try to populate abbr->full from roster
    for p in roster_index:
        ab = (p.get("Team") or "").strip().upper()
        full = (p.get("TeamName") or p.get("TeamFullName") or p.get("FullTeamName") or "").strip()
        if ab and full and ab not in abbr_to_full:
            abbr_to_full[ab] = full

    logo_index = scan_logo_files()
    print(f"[info] Indexed {len(logo_index)} logo keys")

    unmatched = []

    rows = []
    for img in sorted(IMAGES_DIR.glob("*")):
        if not img.is_file():
            continue
        if img.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue

        base = img.stem  # filename without extension
        display_name, is_rookie = clean_display_name(base)

        # Attempt direct map
        key_full = norm(display_name)
        team_abbr = name_to_team.get(key_full, "")

        # If not found, try FIRST + LAST token heuristics (nickname/formal & initial)
        if not team_abbr:
            tokens = tokenize_name(display_name)
            if len(tokens) >= 2:
                first, last = tokens[0], tokens[-1]
                # try nickname variants
                for v in nickname_variants(first):
                    k = norm(f"{v} {last}")
                    team_abbr = name_to_team.get(k, "")
                    if team_abbr:
                        break
                # try first initial + last
                if not team_abbr:
                    k = norm(f"{first[:1]} {last}")
                    team_abbr = name_to_team.get(k, "")

        # If still not found, try last-name + same-first-initial across index (loose)
        if not team_abbr:
            tokens = tokenize_name(display_name)
            if len(tokens) >= 2:
                first, last = tokens[0], tokens[-1]
                target_last = norm(last)
                first_variants = {v[:1] for v in nickname_variants(first)}
                # scan name_to_team keys for same last and initial (cheap heuristic)
                for k in name_to_team.keys():
                    # reconstruct rough first+last from key by splitting on alpha groups
                    # (since norm() removed separators, we approximate: end with last)
                    if k.endswith(target_last):
                        # get leading part (roughly first) by removing last suffix
                        lead = k[:len(k)-len(target_last)]
                        if not lead:
                            continue
                        fi = lead[0]  # first initial char in normalized
                        if fi in first_variants:
                            team_abbr = name_to_team[k]
                            break

        team_full = abbr_to_full.get(team_abbr, "")

        # Resolve logo by abbr/full
        logo_path = None
        if team_abbr or team_full:
            lp = choose_logo_for_team(team_abbr, team_full, logo_index)
            if lp:
                logo_path = rel_to_cards(lp)

        if not team_abbr:
            unmatched.append(display_name)

        row = [
            rel_to_cards(img),                # image_file (relative to /cards)
            display_name,                     # name_text
            team_full or team_abbr,           # team_text
            logo_path or "",                  # logo_file
            "true" if is_rookie else "false"  # is_rookie
        ]
        rows.append(row)

    OUTPUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["image_file", "name_text", "team_text", "logo_file", "is_rookie"])
        w.writerows(rows)

    print(f"[done] Wrote {len(rows)} rows → {OUTPUT_CSV}")
    if unmatched:
        print(f"[note] {len(unmatched)} names didn’t auto-map to a team (showing up to 20):")
        for nm in unmatched[:20]:
            print("  -", nm)
        print("      Add a nickname to NICKNAME_TO_FORMAL or adjust the filename to help mapping.")

if __name__ == "__main__":
    main()