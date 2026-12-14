"""Writes the "Controls" block of minecraft.html (between <!-- keys:start --> and <!-- keys:end -->).

Keys come from the pack's default layout, config/defaultoptions/keybindings.txt, so the page follows the layout
when it changes. Keys the pack leaves at the mod's own default aren't in that file: those rows give the key as a
fallback. Run after every keybind change:  python design/website/build_keys.py
In game, players see their own keys with /keys (ORK Core's Hotkeys screen).
"""
import html
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
LAYOUT = ROOT / 'config' / 'defaultoptions' / 'keybindings.txt'
PAGE = pathlib.Path(__file__).resolve().parent / 'minecraft.html'

# (mapping or None, fallback key, Norwegian, English). A row with several mappings joins them with " / ".
GROUPS = [
    ('Din karakter', 'Your character', [
        ('key.orkui.menu', None, 'ORK-menyen: knapper inn i alle viktige menyer', 'ORK menu: buttons into every important menu'),
        ('key.neoorigins.skill_1', None, 'Rase-evne', 'Race ability'),
        ('key.neoorigins.class_skill', None, 'Klasse-evne', 'Class ability'),
        ('key.neoorigins.view_info', None, 'Info om rase og klasse', 'Race and class info'),
        ('key.neoorigins.toggle_night_vision', None, 'Mørkesyn av/på (alver, dverger, gnomer, tieflinger, warlocks)', 'Darkvision on/off (elves, dwarves, gnomes, tieflings, warlocks)'),
        ('key.puffish_skills.open', 'K', 'Ferdighetstreet (Paths of the Dale)', 'Skill tree (Paths of the Dale)'),
        ('key.kubejs.ork_abilities', None, 'Evner fra treet: slå av og på', 'Abilities from the tree: switch on and off'),
        ('key.orkui.dice', None, 'Terningshjulet: evnesjekker, redningskast, ferdigheter', 'Dice wheel: ability checks, saves, skills'),
    ]),
    ('Hurtigtast-evner (låses opp i treet)', 'Hotkey abilities (unlocked in the tree)', [
        ('key.neoorigins.hotkey.1', None, 'Mighty Shove (STR)', 'Mighty Shove (STR)'),
        ('key.neoorigins.hotkey.2', None, 'Dash (DEX)', 'Dash (DEX)'),
        ('key.neoorigins.hotkey.3', None, 'Iron Constitution (CON)', 'Iron Constitution (CON)'),
        ('key.neoorigins.hotkey.4', None, 'Detect Magic (INT)', 'Detect Magic (INT)'),
        ('key.neoorigins.hotkey.5', None, 'Keen Senses (WIS)', 'Keen Senses (WIS)'),
        ('key.neoorigins.hotkey.6', None, 'Command (CHA)', 'Command (CHA)'),
        ('key.neoorigins.hotkey.7', None, 'Defensive Stance', 'Defensive Stance'),
        ('key.neoorigins.hotkey.8', None, "Tinker's Mend", "Tinker's Mend"),
    ]),
    ('Kamp og magi', 'Combat and magic', [
        (None, 'R', 'Kamprulle (Combat Roll)', 'Combat roll'),
        ('key.irons_spellbooks.spellbook_cast', None, 'Kast valgt trylleformel', 'Cast the selected spell'),
        ('key.irons_spellbooks.spell_wheel', None, 'Trylleformel-hjulet (hold)', 'Spell wheel (hold)'),
        ('key.irons_spellbooks_pufferfish_compat.cast_innate', None, 'Kast formel fra treet', 'Cast a spell from the tree'),
        ('key.irons_spellbooks_pufferfish_compat.open_wheel', None, 'Hjul for formler fra treet', 'Wheel for spells from the tree'),
        (['key.cataclysm.ability', 'key.cataclysm.boots_ability'], None, 'Cataclysm-utstyr: våpen, hjelm, brystplate, støvler (Alt+1 til 4)', 'Cataclysm gear: weapon, helmet, chestplate, boots (Alt+1 to 4)'),
        (['key.monsterspellbooks.ability_weapon', 'key.monsterspellbooks.ability_spellbook'], None, 'Monsters & Spellbooks-gjenstander (Alt+5 til 9)', 'Monsters & Spellbooks items (Alt+5 to 9)'),
        ('supplementaries.keybind.quiver', None, 'Velg piler i koggeret', 'Choose arrows in the quiver'),
    ]),
    ('Ting og verden', 'Items and the world', [
        (None, 'B', 'Ryggsekken', 'Your backpack'),
        ('key.toms_storage.open_terminal', None, 'Trådløs lagerterminal', 'Wireless storage terminal'),
        ('key.curios.open.desc', None, 'Smykker og relikvier (Curios)', 'Trinkets and relics (Curios)'),
        ('quark.keybind.sort_container', None, 'Sorter kisten og inventaret (i en meny)', 'Sort the chest and your inventory (in a menu)'),
        (None, 'M', 'Kartet', 'The map'),
        (None, '`', 'Ultimine (hold), piltastene bytter form', 'Ultimine (hold), arrow keys change the shape'),
        (None, 'Ctrl+T', 'Verdensnivå (Apotheosis)', 'World tier (Apotheosis)'),
        ('key.simplytooltips.cycle_tab', None, 'Bla i tooltip-faner (i inventaret)', 'Cycle tooltip tabs (in the inventory)'),
        ('fdlib.key.end_cutscene', None, 'Hopp over en boss-introduksjon', 'Skip a boss intro'),
    ]),
    ('Stemmechat', 'Voice chat', [
        ('key.voice_chat', None, 'Innstillinger for stemmechat', 'Voice chat settings'),
        ('key.voice_chat_group', None, 'Stemmegrupper', 'Voice groups'),
        ('key.mute_microphone', None, 'Demp mikrofonen', 'Mute your microphone'),
        ('key.disable_voice_chat', None, 'Slå av stemmechat', 'Turn voice chat off'),
        (None, 'Caps Lock', 'Trykk for å snakke (bare i push-to-talk)', 'Push to talk (push-to-talk mode only)'),
    ]),
]

NAMES = {'backspace': 'Backspace', 'tab': 'Tab', 'caps.lock': 'Caps Lock', 'grave.accent': '`', 'left.alt': 'Left Alt'}
MOUSE = {'left': 'Left click', 'right': 'Right click', 'middle': 'Middle click'}


def load_layout():
    keys = {}
    for line in LAYOUT.read_text(encoding='utf-8').splitlines():
        m = re.match(r'^key_(.+?):(key\.(?:keyboard|mouse)\.[^:]+)(?::(\w+))?$', line.strip())
        if m:
            keys[m.group(1)] = (m.group(2), m.group(3))
    return keys


def pretty(code, mod):
    if code.endswith('.unknown'):
        return None
    kind, name = code.split('.', 2)[1:]
    if kind == 'mouse':
        k = MOUSE.get(name, 'Mouse ' + name)
    else:
        k = NAMES.get(name, name.upper() if len(name) == 1 else name.replace('.', ' ').title())
    return ({'ALT': 'Alt+', 'CONTROL': 'Ctrl+', 'SHIFT': 'Shift+'}.get(mod, '') if mod else '') + k


def kbd(text):
    parts = [p for p in re.split(r'(\+)', text) if p != '+']
    return '+'.join('<kbd>%s</kbd>' % html.escape(p) for p in parts)


def main():
    layout = load_layout()
    out, missing = [], []
    out.append('<div class="mc-keys">')
    for nb, en, rows in GROUPS:
        out.append('  <section class="mc-keys-group">')
        out.append('    <h4><span lang="nb">%s</span><span lang="en">%s</span></h4>' % (html.escape(nb), html.escape(en)))
        out.append('    <dl>')
        for mapping, fallback, rnb, ren in rows:
            maps = mapping if isinstance(mapping, list) else ([mapping] if mapping else [])
            shown = []
            for m in maps:
                if m in layout:
                    p = pretty(*layout[m])
                    if p:
                        shown.append(p)
                elif not fallback:
                    missing.append(m)
            if not shown and fallback:
                shown = [fallback]
            if not shown:
                continue
            keys = ' &ndash; '.join(kbd(s) for s in shown)
            out.append('      <dt>%s</dt><dd><span lang="nb">%s</span><span lang="en">%s</span></dd>'
                       % (keys, html.escape(rnb), html.escape(ren)))
        out.append('    </dl>')
        out.append('  </section>')
    out.append('</div>')
    if missing:
        sys.exit('Not in the layout and no fallback: ' + ', '.join(missing))
    page = PAGE.read_text(encoding='utf-8')
    start, end = '<!-- keys:start -->', '<!-- keys:end -->'
    if start not in page or end not in page:
        sys.exit('Markers missing in minecraft.html')
    a = page.index(start) + len(start)
    b = page.index(end)
    page = page[:a] + '\n' + '\n'.join('      ' + l for l in out) + '\n      ' + page[b:]
    PAGE.write_text(page, encoding='utf-8', newline='\n')
    print('Controls written:', sum(len(g[2]) for g in GROUPS), 'rows')


if __name__ == '__main__':
    main()
