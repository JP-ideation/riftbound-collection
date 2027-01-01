#!/usr/bin/env python3
"""
Erzeugt data/meta.json aus den Turnierlisten unten.

Jede Karte wird gegen data/cards.json, die Domain-Identität der Legende und
die Bannliste geprüft; was nicht passt, fällt mit Hinweis heraus. Danach
immer `node scripts/validate-meta.mjs` laufen lassen.

Neue Liste: Eintrag in `decks` ergänzen (legend = fullName der Legende,
cards = "Anzahl Name; Anzahl Name; …"), weight=2 für Listen nach der
letzten Bannwelle. Tierliste: TIERS anpassen.
"""
import json, re, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DB = json.load(open(os.path.join(ROOT, 'data/cards.json')))['cards']
by = {}
for c in DB:
    by.setdefault(c['fullName'].lower(), c)
# Signatur-Karten heißen in der Datenbank „Name, Champion“ (z. B. „Showstopper, Sett“),
# in Decklisten meist nur „Name“: eindeutige Kurzform zusätzlich eintragen.
_short = {}
for k, c in list(by.items()):
    if ', ' in k: _short.setdefault(k.split(', ')[0], set()).add(k)
for k, full in _short.items():
    if k not in by and len(full) == 1: by[k] = by[next(iter(full))]
BANNED = set(m.lower() for m in re.findall(r"^\s*['\"](.+?)['\"],", open(os.path.join(ROOT, 'js/banlist.js')).read(), re.M))
# Letzte Bannwelle (BANNED_NEW in banlist.js): Listen von davor behalten diese Karten als
# Turnierhistorie – die App markiert sie als gebannt und ersetzt sie im Nachbau.
_bl = open(os.path.join(ROOT, 'js/banlist.js')).read()
BANNED_NEW = set(m.lower() for m in re.findall(r"^\s*['\"](.+?)['\"],", _bl.split('BANNED_NEW')[1].split(']);')[0], re.M))
BANNED_AS_OF = re.search(r"BANNED_AS_OF = '([\d-]+)'", _bl)[1]
MOBA = 'mobalytics.gg'
decks = [
 dict(legend='Pridestalker', champion='Rengar', event='Regional Qualifier Los Angeles (DSG Prismaticism, 14-0-2) – nach dem Bann', placement='1.', date='2026-09-27', source='riftbound.zone / riftmana.com', weight=2,
   cards='1 Rengar, Trophy Hunter; 3 Punch First; 3 Sabotage; 3 Inferna; 3 Irresistible Faefolk; 3 Pit Rookie; 2 Thrill of the Hunt; 2 First Mate; 3 Grim Apothecary; 3 Kinkou Initiate; 2 Nidalee, Cat Form; 1 Pakaa Cub; 1 Pyke, Dockside Butcher; 2 Rampage; 3 Kai\'Sa, Survivor; 3 Noxus Hopeful; 1 Darius, Trifarian; 1 Ferrous Forerunner'),
 dict(legend='Blade Dancer', champion='Irelia', event='Regional Qualifier Los Angeles (Xeno) – nach dem Bann', placement='2.', date='2026-09-27', source='riftbound.gg / riftwatch.gg', weight=2,
   cards='1 Irelia, Fervent; 1 Abandon; 1 Akali, Silent; 2 Boots of Swiftness; 2 Charm; 3 Defiant Dance; 3 Defy; 3 Discipline; 2 En Garde; 1 Flash; 1 Guardian Angel; 1 Gust; 1 Not So Fast; 1 Pyke, Returned; 2 Ride the Wind; 3 Scuttle Crab; 2 Star-Crossed; 3 Stellacorn Herder; 3 Tideturner; 1 Twilight Shroud; 1 Vex, Apathetic; 2 Zhonya\'s Hourglass'),
 # --- Radiance (seit 23.10.2026): era='Radiance', zählen voll ---
 dict(legend='The Exile', champion="Riven", event='Regional Championship Europe, Stuttgart (DiamondHat) – Radiance, 315 Spieler', placement='3.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Riven, Broken Blade; 1 Teemo, Scout; 2 Tideturner; 3 Bedeviling Stranger; 2 Scuttle Crab; 3 Reckless Innovator; 2 Blitzcrank, Impassive; 3 Astral Heron; 1 Baron Nashor; 2 Defy; 1 En Garde; 2 Gust; 3 Discipline; 2 Rebuke; 1 Not So Fast; 2 Switcheroo; 3 Zhonya\'s Hourglass; 3 The Good Stuff; 3 Blade of the Exile'),
 dict(legend='The Exile', champion="Riven", event='Regional Championship Europe, Stuttgart (BQO Caravaggio) – Radiance, 315 Spieler', placement='4.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Riven, Broken Blade; 3 Discipline; 3 Tideturner; 3 Stellacorn Herder; 3 Astral Heron; 3 Bedeviling Stranger; 3 Blade of the Exile; 2 Defy; 2 Zhonya\'s Hourglass; 2 Gust; 2 Switcheroo; 2 Battle Preparations; 2 Reckless Innovator; 1 Charm; 1 Rebuke; 1 Traveling Merchant; 1 Not So Fast; 1 Scuttle Crab; 1 Star-Crossed; 1 Baron Nashor; 2 Blitzcrank, Impassive'),
 dict(legend='The Exile', champion="Riven", event='Regional Championship Europe, Stuttgart (lets see lol) – Radiance, 315 Spieler; Champion in der Quelle nicht angegeben – Riven, Broken Blade angenommen', placement='6.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Riven, Broken Blade; 3 Discipline; 3 Tideturner; 3 Stellacorn Herder; 3 Astral Heron; 3 Bedeviling Stranger; 3 Blade of the Exile; 2 Defy; 2 Zhonya\'s Hourglass; 2 Gust; 2 Switcheroo; 2 Battle Preparations; 2 Reckless Innovator; 1 Charm; 1 Rebuke; 1 Traveling Merchant; 1 Not So Fast; 1 Scuttle Crab; 1 Star-Crossed; 1 Baron Nashor; 2 Blitzcrank, Impassive'),
 dict(legend='Heart of the Tempest', champion="Kennen", event='Regional Championship Europe, Stuttgart (HXN Gonkra) – Radiance, 315 Spieler', placement='7.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Kennen, Storm of Shuriken; 3 Traveling Merchant; 1 Tideturner; 2 Bedeviling Stranger; 3 Trifarian Captain; 2 Reckless Innovator; 2 Fizz, Trickster; 3 Nocturne, Horrifying; 3 Rhasa the Sunderer; 2 Gust; 3 Lightning Rush; 2 Ride the Wind; 1 Hard Bargain; 2 Switcheroo; 2 Star-Crossed; 3 Seal of Discord; 1 Burn Away; 2 Edge of Night; 2 Last Rites'),
 dict(legend='Heart of the Tempest', champion="Kennen", event='Regional Championship Europe, Stuttgart (On Curve Willy) – Radiance, 315 Spieler', placement='8.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Kennen, Storm of Shuriken; 3 Traveling Merchant; 1 Tideturner; 2 Bedeviling Stranger; 3 Trifarian Captain; 2 Fizz, Trickster; 2 Tornado Warrior; 3 Nocturne, Horrifying; 3 Tail-Cloaked Matriarch; 3 Rhasa the Sunderer; 3 Gust; 3 Lightning Rush; 2 Ride the Wind; 1 Switcheroo; 2 Star-Crossed; 3 Seal of Discord; 1 An Offer You Can\'t Refuse; 2 Last Rites'),
 dict(legend='Heart of the Tempest', champion="Kennen", event='Regional Championship Europe, Stuttgart (ASC Evansrhim) – Radiance, 315 Spieler', placement='1.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Kennen, Storm of Shuriken; 3 Traveling Merchant; 3 Rhasa the Sunderer; 3 Seal of Discord; 3 Lightning Rush; 3 Trifarian Captain; 2 Gust; 2 Edge of Night; 2 Switcheroo; 2 Last Rites; 2 Star-Crossed; 2 Reckless Innovator; 2 Bedeviling Stranger; 1 Rebuke; 1 Ride the Wind; 1 Tideturner; 1 Hidden Blade; 1 Hard Bargain; 1 An Offer You Can\'t Refuse; 3 Nocturne, Horrifying; 1 Fizz, Trickster'),
 dict(legend='The Exile', champion="Riven", event='Regional Championship Europe, Stuttgart (Sonecon) – Radiance, 315 Spieler', placement='2.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Riven, Broken Blade; 3 Discipline; 3 Zhonya\'s Hourglass; 3 Stellacorn Herder; 3 Astral Heron; 3 Blade of the Exile; 2 Defy; 2 Gust; 2 Traveling Merchant; 2 Tideturner; 2 Switcheroo; 2 Scuttle Crab; 2 Reckless Innovator; 2 Bedeviling Stranger; 1 En Garde; 1 Rebuke; 1 Not So Fast; 1 Star-Crossed; 1 Baron Nashor; 1 Battle Preparations; 2 Blitzcrank, Impassive'),
 dict(legend='Daughter of the Void', champion="Kai'Sa", event='Regional Championship Europe, Stuttgart (CTCG DZiden) – Radiance, 315 Spieler', placement='5.', date='2026-11-08', source='runesandrift.com', weight=2.5, era='Radiance',
   cards='1 Kai\'Sa, Survivor; 3 Plundering Poro; 2 Lecturing Yordle; 3 Bilgewater Tracker; 3 Noxus Hopeful; 3 Brynhir Thundersong; 3 Thousand-Tailed Watcher; 2 The Empyrean; 3 Hextech Ray; 3 Stupefy; 1 Bellows Breath; 3 Falling Star; 2 Smoke Screen; 1 Brittle Steel; 3 Temporal Breach; 2 Singularity; 2 Time Warp'),
 dict(legend='The Exile', champion="Riven", event='Riftbound Showdown Orlando (MERC Koopastar) – Radiance, 556 Spieler', placement='1.', date='2026-11-01', source='runesandrift.com', weight=2, era='Radiance',
   cards='1 Riven, Broken Blade; 3 Discipline; 3 Zhonya\'s Hourglass; 3 Tideturner; 3 Stellacorn Herder; 3 Astral Heron; 3 Reckless Innovator; 3 Bedeviling Stranger; 3 Blade of the Exile; 2 Defy; 2 Gust; 2 Rebuke; 2 Scuttle Crab; 1 Not So Fast; 1 Switcheroo; 1 Star-Crossed; 1 Baron Nashor; 1 Battle Preparations; 2 Blitzcrank, Impassive'),
 dict(legend='Voidreaver', champion="Kha'Zix", event='Riftbound Showdown Orlando (LURK xSimo) – Radiance, 556 Spieler', placement='3.', date='2026-11-01', source='runesandrift.com', weight=2, era='Radiance',
   cards='1 Kha\'Zix, Mutating Horror; 3 Punch First; 3 Irresistible Faefolk; 3 Void Assault; 3 Reckless Innovator; 3 The Good Stuff; 2 Traveling Merchant; 2 Shadow Order Disciple; 2 Up from the Deep; 1 Sabotage; 1 Gust; 1 Ride the Wind; 1 Tideturner; 1 Hard Bargain; 1 Switcheroo; 1 Star-Crossed; 1 Onslaught; 1 Rampage; 1 Bloodscent Swarm; 2 Fizz, Trickster; 2 Rengar, Trophy Hunter; 2 Vex, Apathetic; 2 Zed, Without a Sound'),
 dict(legend='Daughter of the Void', champion="Kai'Sa", event='Riftbound Showdown Orlando (Frosty) – Radiance, 556 Spieler', placement='4.', date='2026-11-01', source='runesandrift.com', weight=2, era='Radiance',
   cards='1 Kai\'Sa, Survivor; 3 Hextech Ray; 3 Noxus Hopeful; 3 Brynhir Thundersong; 3 Falling Star; 3 Lecturing Yordle; 3 Stupefy; 3 Thousand-Tailed Watcher; 3 Temporal Breach; 3 Bilgewater Tracker; 2 Smoke Screen; 2 Singularity; 2 Time Warp; 2 Bellows Breath; 2 The Empyrean; 1 Consult the Past; 1 Brittle Steel'),
 dict(legend='Defender of Tomorrow', champion="Jayce", event='Riftbound Showdown Orlando (Swagyolo420yea) – Radiance, 556 Spieler', placement='7.', date='2026-11-01', source='runesandrift.com', weight=2, era='Radiance',
   cards='1 Jayce, Brilliant Inventor; 3 Garbage Grabber; 3 Flurry of Blades; 3 Mobilize; 3 Catalyst of Aeons; 3 Dazzling Aurora; 3 Bellows Breath; 3 Gutter Palace; 3 Elder Dragon; 3 Dredge Up; 3 Clairvoyance; 3 Platewyrm Egg; 2 Repulse; 1 Progress Day; 1 Sabotage; 1 Temporal Breach; 1 Avalanche'),
 dict(legend='The Exile', champion='Riven', event='LDXP Sacramento Riftbound Showdown (Nam Dang) – Radiance, 755 Spieler', placement='1.', date='2026-10-26', source='runesandrift.com', weight=2, era='Radiance',
   cards="1 Riven, Broken Blade; 3 Astral Heron; 2 Battle Preparations; 2 Bedeviling Stranger; 3 Blade of the Exile; 2 Blitzcrank, Impassive; 3 Defy; 3 Discipline; 2 Gust; 1 Not So Fast; 1 Rebuke; 2 Reckless Innovator; 3 Scuttle Crab; 1 Star-Crossed; 3 Stellacorn Herder; 2 Switcheroo; 3 Tideturner; 3 Zhonya's Hourglass"),
 dict(legend='Herald of the Arcane', champion='Viktor', event='LDXP Sacramento Riftbound Showdown (Calvin Jin) – Radiance, 755 Spieler', placement='2.', date='2026-10-26', source='runesandrift.com', weight=2, era='Radiance',
   cards="1 Viktor, Leader; 1 B.F. Sword; 3 Bellows Breath; 1 Blood Money; 3 Carrion Dredger; 3 Concert Poster; 3 Cull the Weak; 1 Facebreaker; 3 Hidden Blade; 3 Imperial Decree; 1 Kennen, Keeper of Balance; 1 Salvage; 3 Shadow's Call; 3 Sprite Burst; 3 Sprite Fountain; 3 Stupefy; 1 Thousand-Tailed Watcher; 3 Wages of Pain"),
 dict(legend='Rogue Assassin', champion='Akali', event='LDXP Sacramento Riftbound Showdown (Alex Gorica) – Radiance, 755 Spieler', placement='3.', date='2026-10-26', source='runesandrift.com', weight=2, era='Radiance',
   cards="1 Akali, Deadly Weapon; 3 Astral Heron; 2 Back Off; 2 Blitzcrank, Impassive; 1 Block; 3 Defy; 3 Discipline; 3 Falling Star; 3 Kai'Sa, Survivor; 3 Long Sword; 1 Mischievous Marai; 3 Mournful Witness; 1 Not So Fast; 1 Noxus Hopeful; 3 Shuriken Flip; 3 Stellacorn Herder; 1 Tomb-Raider Barbara; 3 Zhonya's Hourglass"),
 dict(legend='Heart of the Tempest', champion='Kennen', event='LDXP Sacramento Riftbound Showdown (Dylan Sumner) – Radiance, 755 Spieler', placement='6.', date='2026-10-26', source='runesandrift.com', weight=2, era='Radiance',
   cards="1 Kennen, Storm of Shuriken; 1 An Offer You Can't Refuse; 1 Carrion Dredger; 1 Edge of Night; 1 Fizz, Trickster; 1 Flash; 2 Gust; 1 Hard Bargain; 2 Last Rites; 3 Lightning Rush; 3 Nocturne, Horrifying; 3 Reckless Innovator; 3 Rhasa the Sunderer; 3 Ride the Wind; 3 Seal of Discord; 1 Shadow Order Disciple; 1 Star-Crossed; 2 Switcheroo; 1 Tideturner; 3 Traveling Merchant; 3 Trifarian Captain"),
 dict(legend='Pridestalker', champion='Rengar', event='LDXP Sacramento Riftbound Showdown (Daniel Vu) – Radiance, 755 Spieler', placement='8.', date='2026-10-26', source='runesandrift.com', weight=2, era='Radiance',
   cards="1 Rengar, Trophy Hunter; 2 Elnuk Herd; 1 Ferrous Forerunner; 2 First Mate; 2 Grim Apothecary; 3 Inferna; 3 Irresistible Faefolk; 3 Kai'Sa, Survivor; 3 Kinkou Initiate; 2 Nidalee, Cat Form; 3 Noxus Hopeful; 3 Pit Rookie; 3 Punch First; 2 Pyke, Dockside Butcher; 2 Rampage; 2 Sabotage; 3 Thrill of the Hunt"),
 dict(legend='Heart of the Tempest', champion='Kennen', event='Runes & Rift Open #25 (Simple) – Radiance, 22 Spieler', placement='1.', date='2026-10-18', source='runesandrift.com', weight=1.2, era='Radiance',
   cards="1 Kennen, Storm of Shuriken; 3 Traveling Merchant; 3 Rhasa the Sunderer; 3 Seal of Discord; 3 Tail-Cloaked Matriarch; 3 Lightning Rush; 3 Trifarian Captain; 2 Gust; 2 Ride the Wind; 2 Last Rites; 2 Tornado Warrior; 2 Bedeviling Stranger; 1 Flash; 1 Switcheroo; 1 Star-Crossed; 1 Shadows of the Past; 1 An Offer You Can't Refuse; 3 Nocturne, Horrifying; 2 Fizz, Trickster; 1 Ezreal, Prodigy"),
 dict(legend='Daughter of the Void', champion="Kai'Sa", event='Runes & Rift Open #25 (Art3mis) – Radiance, 22 Spieler', placement='2.', date='2026-10-18', source='runesandrift.com', weight=1.2, era='Radiance',
   cards="1 Kai'Sa, Survivor; 3 Hextech Ray; 3 Noxus Hopeful; 3 Brynhir Thundersong; 3 Falling Star; 3 Stupefy; 3 Watchful Sentry; 3 Thousand-Tailed Watcher; 3 Plundering Poro; 3 Temporal Breach; 2 Lecturing Yordle; 2 Smoke Screen; 2 Bilgewater Tracker; 2 The Empyrean; 1 Orb of Regret; 1 Time Warp; 1 Bellows Breath; 1 Lost to the Sands"),
 dict(legend='The Exile', champion='Riven', event='Runes & Rift Open #25 (AA Romomo) – Radiance, 22 Spieler', placement='3.', date='2026-10-18', source='runesandrift.com', weight=1.2, era='Radiance',
   cards="1 Riven, Broken Blade; 3 Defy; 3 Discipline; 3 Zhonya's Hourglass; 3 Stellacorn Herder; 3 Astral Heron; 3 Reckless Innovator; 3 Bedeviling Stranger; 3 Blade of the Exile; 2 Meditation; 2 Tideturner; 2 Scuttle Crab; 2 Battle Preparations; 1 Gust; 1 Rebuke; 1 Star-Crossed; 1 Abandon; 1 Baron Nashor; 1 Ki Burst; 1 Siren's Song"),
 dict(legend='Boy Who Shattered Time', champion='Ekko', event='Runes & Rift Open #25 (Yaw) – Radiance, 22 Spieler', placement='6.', date='2026-10-18', source='runesandrift.com', weight=1.2, era='Radiance',
   cards="1 Ekko, Ingenious; 3 Noxus Hopeful; 3 Stupefy; 3 Inferna; 3 Plundering Poro; 2 Cleave; 2 Brynhir Thundersong; 2 Falling Star; 2 Thousand-Tailed Watcher; 2 Time Warp; 2 Mischievous Marai; 2 Shock Blast; 2 Temporal Breach; 2 Bilgewater Tracker; 3 Kai'Sa, Survivor; 2 Vayne, Hunter; 2 Pyke, Dockside Butcher; 2 Ekko, Revolutionary"),
 dict(legend='Emperor of the Sands', champion='Azir', event='Regional Qualifier Los Angeles (MICE Squirtle, 12-2-1) – nach dem Bann; En Garde/Sterak\'s Gage je Quelle 2–3 bzw. teils fehlend', placement='3.', date='2026-09-27', source='mobalytics.gg / riftwatch.gg', weight=2,
   cards="1 Azir, Sovereign; 3 Arise!; 3 B.F. Sword; 3 Back Off; 3 Brutalizer; 3 Defy; 3 Discipline; 3 Doran's Shield; 3 Eye of the Herald; 3 Guards!; 3 Hidden Blade; 3 Soul Sword; 2 Deathgrip; 2 En Garde; 2 Sterak's Gage"),
 dict(legend='Wuju Bladesman, Starter', champion='Master Yi', event='Regional Qualifier Utrecht (Bakura)', placement='Top 8', date='2026', source=MOBA,
   cards='3 Lonely Poro; 3 Pit Rookie; 3 Scuttle Crab; 3 First Mate; 2 Akshan, Mischievous; 3 Rengar, Trophy Hunter; 2 Ruin Runner; 2 Zhonya\'s Hourglass; 3 Charm; 3 Defy; 2 En Garde; 3 Punch First; 1 Sabotage'),
 dict(legend='Blade Dancer', champion='Irelia', event='Regional Qualifier Singapur (Big Willy Dfoe)', placement='Best-Of', date='2026-09-05', source=MOBA,
   cards='1 Irelia, Fervent; 1 Lonely Poro; 3 Scuttle Crab; 3 Tideturner; 1 Pyke, Returned; 2 Akali, Silent; 3 Stellacorn Herder; 2 Guardian Angel; 3 Boots of Swiftness; 1 Edge of Night; 2 Charm; 3 Defiant Dance; 3 Defy; 2 En Garde; 2 Stacked Deck; 3 Discipline; 2 Flash; 1 Rebuke; 2 Ride the Wind'),
 dict(legend='Rogue Assassin', champion='Akali', event='Regional Qualifier Barcelona (ASC HaruKaze)', placement='Best-Of', date='2026-08', source=MOBA,
   cards='1 Akali, Deadly Weapon; 3 Lonely Poro; 3 Scuttle Crab; 3 Stellacorn Herder; 1 Irelia, Fervent; 1 Astral Heron; 2 Long Sword; 2 Zhonya\'s Hourglass; 3 Defy; 2 En Garde; 3 Shuriken Flip; 3 Discipline; 2 Falling Star'),
 dict(legend='Heart of the Tempest', champion='Kennen', event='Regional Qualifier Barcelona (ECL Mosik) – vor dem Bann', placement='Top 8', date='2026-08-23', source=MOBA,
   cards='1 Kennen, Storm of Shuriken; 1 Gust Monk; 2 Tideturner; 3 Traveling Merchant; 2 Fizz, Trickster; 3 Nocturne, Horrifying; 1 Tail-Cloaked Matriarch; 1 Baron Nashor; 3 Rhasa the Sunderer; 3 Seal of Discord; 2 Last Rites; 2 Gust; 3 Lightning Rush; 3 Stacked Deck; 1 Hard Bargain; 1 Rebuke; 3 Ride the Wind; 1 Switcheroo; 2 Star-Crossed; 1 Up from the Deep; 1 The Harrowing'),
 dict(legend='Defender of Tomorrow', champion='Jayce', event='Regional Qualifier Singapur (justmilkey)', placement='Best-Of', date='2026-09', source=MOBA,
   cards='1 Jayce, Brilliant Inventor; 3 Elder Dragon; 2 Garbage Grabber; 3 Platewyrm Egg; 1 Gutter Palace; 3 Dazzling Aurora; 3 Bellows Breath; 2 Flurry of Blades; 2 Sabotage; 1 Downstage Dramatics; 3 Dredge Up; 3 Mobilize; 3 Catalyst of Aeons; 1 Deadly Flourish; 1 Rocket Barrage; 3 Promising Future; 2 Sprite Burst; 3 Clairvoyance'),
 dict(legend='Void Burrower', champion="Rek'Sai", event='Regional Qualifier Barcelona (Kevplayer)', placement='Best-Of', date='2026-08', source=MOBA,
   cards="1 Rek'Sai, Breacher; 3 Carrion Dredger; 3 Honest Broker; 2 Inferna; 3 Noxian Emissary; 3 Faithful Manufactor; 2 Vanguard Captain; 1 Vi, Peacekeeper; 3 Noxus Hopeful; 3 Undertitan; 1 Rage Amplifier; 3 Blood Rush; 2 Cleave; 3 Cull the Weak; 3 Falling Star; 1 Hidden Blade; 3 Void Rush"),
 dict(legend='Prodigal Explorer', champion='Ezreal', event='Regional Qualifier Barcelona (PoW SpaghetiCode)', placement='Best-Of', date='2026-08', source=MOBA,
   cards='1 Ezreal, Prodigy; 3 Bewitching Spirit; 2 Fizz, Trickster; 2 Vex, Apathetic; 2 Thousand-Tailed Watcher; 2 Pack of Wonders; 3 Bellows Breath; 3 Stupefy; 3 Stacked Deck; 1 Deadly Flourish'),
 dict(legend='Emperor of the Sands', champion='Azir', event='Regional Qualifier Utrecht (Squirtle)', placement='1.', date='2026', source=MOBA,
   cards="1 Azir, Sovereign; 1 Scuttle Crab; 1 Vi, Peacekeeper; 3 Doran's Shield; 3 Eye of the Herald; 3 Soul Sword; 3 Brutalizer; 3 B.F. Sword; 3 Defy; 3 En Garde; 3 Deathgrip; 3 Discipline; 3 Hidden Blade; 2 Back Off; 2 Guards!; 3 Arise!"),
 dict(legend='Dark Child, Starter', champion='Annie', event='Regional Qualifier Hartford (Prismaticism)', placement='Top 8', date='2026', source=MOBA,
   cards="1 Annie, Stubborn; 3 Inferna; 2 Overzealous Fan; 3 Traveling Merchant; 2 Grim Apothecary; 3 Rengar, Pouncing; 3 Kai'Sa, Survivor; 3 Noxus Hopeful; 2 Vex, Apathetic; 3 Ferrous Forerunner; 3 Long Sword; 2 Cleave; 3 Stacked Deck; 1 Abandon; 3 Flash; 1 Hard Bargain; 2 Star-Crossed"),
 dict(legend='Scorn of the Moon', champion='Diana', event='Regional Qualifier Sydney (CTG Alanzq)', placement='Top 8', date='2026', source=MOBA,
   cards="1 Diana, Lunari; 1 Plundering Poro; 3 Ravenbloom Student; 3 Tideturner; 3 Kha'Zix, Mutating Horror; 3 Vex, Apathetic; 3 Hwei, Brooding Painter; 2 Vex, Cheerless; 1 Thousand-Tailed Watcher; 1 Existential Dread; 3 Stacked Deck; 3 Stupefy; 2 Abandon; 3 Flash; 2 Ride the Wind; 1 Eclipse; 3 Moonfall; 2 Star-Crossed"),
 dict(legend='Scorn of the Moon', champion='Diana', event='Regional Qualifier Hartford (ASC Evansrhim)', placement='Top 8', date='2026', source=MOBA,
   cards="1 Diana, Lunari; 3 Ravenbloom Student; 3 Tideturner; 2 Traveling Merchant; 2 Fizz, Trickster; 3 Vex, Apathetic; 3 Hwei, Brooding Painter; 1 Sprite Fountain; 1 Acceptable Losses; 2 Gust; 3 Stacked Deck; 3 Stupefy; 2 Flash; 2 Hard Bargain; 2 Ride the Wind; 1 Smoke Screen; 1 Eclipse; 3 Moonfall; 2 Star-Crossed"),
 dict(legend='The Boss', champion='Sett', event='Regional Qualifier Utrecht (CTCG Collin K)', placement='3.', date='2026', source=MOBA,
   cards='1 Sett, Kingpin; 1 Punch First; 1 Repulse; 1 Sabotage; 1 Showstopper; 1 Challenge; 1 Cithria of Cloudfield; 1 Hidden Blade; 1 Irresistible Faefolk; 1 Pit Rookie; 1 Arena Bar; 1 Call to Glory; 1 First Mate; 1 Fiora, Victorious; 1 Kinkou Monk; 1 Rengar, Trophy Hunter; 1 Vi, Peacekeeper'),
 dict(legend='Herald of the Arcane', champion='Viktor', event='Regional Qualifier Utrecht (Rednaxell)', placement='2.', date='2026', source=MOBA,
   cards="3 Carrion Dredger; 3 Honest Broker; 2 Card Sharp; 1 Chakram Dancer; 3 Xin Zhao, Vigilant; 2 Vi, Peacekeeper; 2 Thousand-Tailed Watcher; 2 Sprite Fountain; 2 Bellows Breath; 3 Stupefy; 3 Cull the Weak; 1 Facebreaker; 3 Hidden Blade; 1 Salvage; 2 Shadow's Call; 1 Eclipse; 2 Wages of Pain; 3 Imperial Decree"),
 dict(legend='Hand of Noxus', champion='Darius', event='Regional Qualifier Utrecht (MICE DiamondHat)', placement='Top 8', date='2026', source=MOBA,
   cards="3 Carrion Dredger; 3 Honest Broker; 2 Inferna; 3 Vanguard Captain; 3 Xin Zhao, Vigilant; 3 Noxus Hopeful; 3 Spectral Matron; 3 Safety Inspector; 2 Vi, Peacekeeper; 2 Seal of Unity; 3 Baited Hook; 1 Falling Star; 3 Hidden Blade; 3 Rally the Troops; 1 Shadow's Call; 1 Grand Strategem"),
 dict(legend='Fire Below the Mountain', champion='Ornn', event='Regional Qualifier Barcelona (MICE TheManland)', placement='1.', date='2026-08-23', source=MOBA,
   cards="1 Ornn, Blacksmith; 3 Seal of Focus; 2 Charm; 1 Cloth Armor; 3 Defy; 3 Poro Snax; 3 Brutalizer; 3 Clockwork Keeper; 1 Guardian Angel; 1 Mask of Foresight; 3 Patched Porobot; 3 Scuttle Crab; 3 Sprite Fountain; 2 Aspiring Engineer; 1 Lecturing Yordle; 3 Pit Crew; 3 Sterak's Gage; 1 Helm of Suppression"),
 dict(legend='Purifier', champion='Lucian', event='Regional Qualifier Hartford (Kaillou)', placement='Best-Of', date='2026', source=MOBA,
   cards="1 Lucian, Merciless; 3 Gem Jammer; 3 Irresistible Faefolk; 1 Legion Rearguard; 2 First Mate; 2 Kinkou Initiate; 3 Kai'Sa, Survivor; 2 Noxus Hopeful; 1 Poppy, Paragon; 2 Ruin Runner; 3 Doran's Blade; 3 Long Sword; 3 Blighted Battleaxe; 1 Trinity Force; 3 Punch First; 2 Sabotage; 2 Challenge; 3 Relentless Pursuit"),
 dict(legend='Purifier', champion='Lucian', event='Regional Qualifier Sydney (LockOn)', placement='Best-Of', date='2026', source=MOBA,
   cards="1 Lucian, Merciless; 2 Gem Jammer; 3 Irresistible Faefolk; 3 First Mate; 3 Kinkou Initiate; 3 Kai'Sa, Survivor; 3 Ruin Runner; 3 Doran's Blade; 3 Skyfall of Areion; 2 Blighted Battleaxe; 3 Trinity Force; 2 Punch First; 2 Sabotage; 2 Challenge; 2 Confront; 3 Relentless Pursuit"),
 dict(legend='Heart of the Tempest', champion='Kennen', event='Convergence #3 (Subops Gastaidon) – nach dem Bann', placement='5.', date='2026-10', source='tcgplayer.com', weight=2,
   cards='3 Seal of Discord; 1 Sivir, Mercenary; 2 Star-Crossed; 1 Switcheroo; 1 Tactical Retreat; 2 Tail-Cloaked Matriarch; 1 Tideturner; 3 Tornado Warrior; 3 Traveling Merchant; 3 Trifarian Gloryseeker; 1 Unsung Hero; 2 Fizz, Trickster; 1 Cemetery Attendant; 1 Edge of Night; 1 Existential Dread; 3 Call to Glory'),
 dict(legend='Bounty Hunter', champion='Miss Fortune', event='Regional Qualifier Utrecht (Vendilion)', placement='Best-Of', date='2026', source=MOBA,
   cards='1 Miss Fortune, Captain; 3 Mindsplitter; 3 Elder Dragon; 3 Scryer\'s Bloom; 2 Last Rites; 3 Dazzling Aurora; 3 Bullet Time; 1 Flurry of Blades; 3 Gust; 2 Repulse; 3 Sabotage; 3 Stacked Deck; 3 Mobilize; 3 Lunar Boon; 3 Catalyst of Aeons; 1 The Harrowing'),
 dict(legend='Chem-Baroness', champion='Renata Glasc', event='Regional Qualifier Singapur (Purp)', placement='Best-Of', date='2026-09', source=MOBA,
   cards="1 Renata Glasc, Mastermind; 2 Enthralling Protector; 3 Patched Porobot; 3 Plundering Poro; 2 Kennen, Keeper of Balance; 3 Pit Crew; 1 Bard, Mercurial; 1 Vi, Peacekeeper; 2 Thousand-Tailed Watcher; 3 Shepherd's Heirloom; 3 Sprite Fountain; 2 Stupefy; 2 Deathgrip; 3 Hidden Blade"),
 dict(legend='Deceiver', champion='LeBlanc', event='Kernkarten aus Top-Listen (Xi\'an Top 8, Sydney 7., RQ Los Angeles 12.)', placement='Top 8', date='2026-09', source=MOBA,
   cards='1 LeBlanc, Fragmented; 3 Soaring Scout; 3 Watchful Sentry; 3 Mirror Image; 2 Karthus, Eternal; 2 Glasc Mixologist; 2 Ruined Rex; 2 Black Rose Dignitary; 2 Honest Broker; 2 Cull the Weak; 2 Deathgrip; 2 Hidden Blade; 2 Harnessed Dragon; 2 Rift Herald; 2 Baited Hook'),
 dict(legend='Loose Cannon', champion='Jinx', event='Regional Qualifier Vancouver (Spiritless)', placement='Best-Of', date='2026', source=MOBA,
   cards="1 Jinx, Demolitionist; 3 Inferna; 2 Overzealous Fan; 1 Tideturner; 3 Traveling Merchant; 3 Vi, Destructive; 3 Pyke, Dockside Butcher; 3 Sharkling; 2 Kha'Zix, Mutating Horror; 3 Noxus Hopeful; 2 Vex, Apathetic; 1 Blood Rush; 2 Cleave; 1 Gust; 2 Stacked Deck; 1 Falling Star; 1 Flash; 1 Hard Bargain; 2 Ride the Wind; 2 Switcheroo; 1 Star-Crossed"),
 dict(legend='Gloomist', champion='Vex', event='Regional Qualifier Sydney (EEP Bonk Repeat)', placement='Top 4', date='2026', source=MOBA,
   cards="1 Vex, Apathetic; 3 Evelynn, Entrancing; 3 Mutated Mouser; 3 Teemo, Scout; 2 Treasure Hunter; 2 Pyke, Returned; 2 Ember Monk; 2 Kha'Zix, Mutating Horror; 2 Sona, Harmonious; 2 Boots of Swiftness; 2 Edge of Night; 2 Defy; 2 Existential Dread; 2 Gust; 3 Discipline; 3 Emperor's Divide; 1 Switcheroo; 2 Back Off; 1 Star-Crossed"),
 dict(legend='Grand Duelist', champion='Fiora', event='Regional Qualifier Singapur (Fr0zen)', placement='Top 8', date='2026-09', source=MOBA,
   cards="1 Fiora, Worthy; 2 Poppy, Paragon; 3 Rengar, Trophy Hunter; 1 Sett, Brawler; 2 Harnessed Dragon; 3 Rift Herald; 3 Elder Dragon; 2 Divining Shells; 3 Shepherd's Heirloom; 3 Dazzling Aurora; 2 Flurry of Blades; 2 Repulse; 3 Sacrifice; 2 Challenge; 3 Mobilize; 2 Riposte; 3 Rampage"),
 dict(legend='Grand Duelist', champion='Fiora', event='Regional Qualifier Atlanta (VVES) – Quelle nennt 41 Karten, 1× Call to Glory gestrichen', placement='Best-Of', date='2026', source=MOBA,
   cards="1 Fiora, Victorious; 3 Pit Rookie; 3 Unsung Hero; 3 First Mate; 2 Spectral Matron; 3 Sett, Brawler; 3 Karma, Channeler; 2 Doran's Blade; 3 B.F. Sword; 3 Punch First; 2 Sabotage; 3 Challenge; 3 Deathgrip; 2 Hidden Blade; 3 Riposte; 1 Call to Glory"),
 dict(legend='Grand Duelist', champion='Fiora', event='Regional Qualifier Vancouver (Ricemaster)', placement='Best-Of', date='2026', source=MOBA,
   cards="1 Fiora, Worthy; 3 Akshan, Mischievous; 3 Fiora, Victorious; 3 Sett, Brawler; 1 Harnessed Dragon; 3 Rift Herald; 3 Elder Dragon; 2 Doran's Blade; 3 Shepherd's Heirloom; 3 Dazzling Aurora; 1 Punch First; 3 Sacrifice; 3 Challenge; 3 Divining Shells; 2 Grim Resolve; 3 Riposte"),
 dict(legend='Voidreaver', champion="Kha'Zix", event='Vendetta-Turnierliste (riftdecks.com)', placement='Top 8', date='2026-09', source='riftdecks.com',
   cards="1 Kha'Zix, Mutating Horror; 2 Baron Nashor; 2 Dragonsoul Sage; 2 Fizz, Trickster; 1 Here to Help; 3 Illaoi, Prophet of the Great Kraken; 3 Irresistible Faefolk; 3 Mister Root; 1 Overt Operation; 2 Punch First; 2 Rampage; 3 Rengar, Trophy Hunter; 1 Ride the Wind; 3 Stacked Deck; 2 Star-Crossed; 1 Switcheroo; 3 Up from the Deep; 3 Void Assault; 2 Zed, Without a Sound"),
 dict(legend='Daughter of the Void', champion="Kai'Sa", event='Kernkarten aus Top-8-Listen (SCG Vegas 10K, RQ Houston) – Anzahl teils geschätzt', placement='Top 8', date='2026', source=MOBA,
   cards="1 Kai'Sa, Survivor; 3 Ravenbloom Student; 3 Hextech Ray; 2 Watchful Sentry; 2 Cleave; 2 Retreat; 2 Stupefy; 2 Falling Star; 2 Pouty Poro; 1 Darius, Trifarian; 2 Thousand-Tailed Watcher; 2 Smoke Screen; 2 Void Seeker"),
]
legends = {c['fullName'].lower(): c for c in DB if c['type']=='legend'}

# --- Listen nach dem Bann vom 23.11.2026 aus scripts/lists/*.json (vollständige Decks mit
# Schlachtfeldern, Runen und Sideboard; Format: parse_rr-Ausgabe, eine Liste je Eintrag) ---
LEGEND_ALIAS = {'wuju bladesman': 'Wuju Bladesman, Starter'}
def legend_of(name):
    short = name.split(', ', 1)[-1]
    return LEGEND_ALIAS.get(short.lower(), short)
for fn in sorted(os.listdir(os.path.join(ROOT, 'scripts/lists'))):
    if not fn.endswith('.json'): continue
    for x in json.load(open(os.path.join(ROOT, 'scripts/lists', fn))):
        champ = x['champion']
        main = [[1, champ]] + x['main']
        n_main = sum(n for n, _ in main)
        note = f' – Quelle nennt {n_main} Hauptdeck-Karten' if n_main != 40 else ''
        decks.append(dict(
            legend=legend_of(x['legend']), champion=champ.split(',')[0], era='Post-Bann', weight=x['weight'],
            event=f"{x['event']} ({x['player']}) – nach dem Bann, {x['players']} Spieler{note}",
            placement=f"{x['place']}.", date=x['date'], source=x['source'], group=x['group'],
            cards='; '.join(f'{n} {c}' for n, c in main),
            battlefields=[c for _, c in x['bf']], runes=x['runes'], side=x['side']))
# Turnier, zu dem eine Liste gehört – für die Turnier-Reiter im Decks-Tab
GROUPS = [
  ('Regional Championship Europe', 'Regional Championship Europe – Stuttgart 2026'),
  ('Showdown Orlando', 'Riftbound Showdown Orlando 2026'),
  ('LDXP Sacramento', 'Riftbound Showdown Sacramento 2026'),
  ('Runes & Rift Open #25', 'Runes & Rift Open #25'),
  ('Regional Qualifier Los Angeles', 'Regional Qualifier Los Angeles 2026'),
]
def group_of(event):
    for key, name in GROUPS:
        if key in event: return name
    return None
out, report = [], []
for d in decks:
    L = legends.get(d['legend'].lower())
    assert L, d['legend']
    ident = set(L['domains'])
    cards, dropped = [], []
    def check(name):
        c = by.get(name.lower())
        if not c: return None, 'nicht in DB'
        if c['type'] not in ('unit','spell','gear'): return None, f'Typ {c["type"]}'
        if any(x!='colorless' and x not in ident for x in c['domains']): return None, f'Domain {c["domains"]}'
        if name.lower() in BANNED and not (name.lower() in BANNED_NEW and d['date'] < BANNED_AS_OF): return None, 'gebannt'
        return c, None
    for part in d['cards'].split(';'):
        m = re.match(r'\s*(\d+)\s+(.+?)\s*$', part)
        n, name = int(m[1]), m[2]
        c = by.get(name.lower())
        if not c: dropped.append(f'{name} (nicht in DB)'); continue
        if c['type'] not in ('unit','spell','gear'): dropped.append(f'{name} (Typ {c["type"]})'); continue
        if any(x!='colorless' and x not in ident for x in c['domains']): dropped.append(f'{name} (Domain {c["domains"]})'); continue
        if name.lower() in BANNED and not (name.lower() in BANNED_NEW and d['date'] < BANNED_AS_OF): dropped.append(f'{name} (gebannt)'); continue
        hit = next((x for x in cards if x[0] == c['fullName']), None)
        if hit: hit[1] = min(hit[1] + n, 3)
        else: cards.append([c['fullName'], min(n,3)])
    side = []
    for n, name in d.get('side', []):
        c, why = check(name)
        if not c: dropped.append(f'{name} (Sideboard, {why})'); continue
        side.append([c['fullName'], n])
    bfs = [by[b.lower()]['fullName'] for b in d.get('battlefields', []) if b.lower() in by and b.lower() not in BANNED]
    runes = [[by[r.lower()]['fullName'], n] for n, r in d.get('runes', []) if r.lower() in by]
    # Vendetta-Listen (vor Radiance) zählen nur ein Viertel: Wo es schon genug
    # Radiance-Community-Decks gibt, sind die das Vorbild (Gewicht 0,6).
    era = d.get('era', 'Vendetta')
    # Vendetta ein Viertel; Radiance-Listen von vor dem Bann (23.11.) 0,4 – sie enthalten gebannte Karten.
    w = d.get('weight', 1) * {'Vendetta': 0.25, 'Radiance': 0.4}.get(era, 1)
    out.append(dict(weight=w, era=era, group=d.get('group') or group_of(d['event']), name=f"{d['champion']} – {L['name']} · {d['event']}", legend=L['fullName'], event=d['event'], placement=d['placement'], date=d['date'], source=d['source'], cards=cards,
        **({'battlefields': bfs} if bfs else {}), **({'runes': runes} if runes else {}), **({'side': side} if side else {})))
    report.append(f"{d['champion']:10} {len(cards):2} Karten ({sum(x[1] for x in cards):2} Ex.) | entfernt: {', '.join(dropped) or '-'}")
print('\n'.join(report))
# Nach dem Bann vom 23.11.2026: riftbound.gg Meta-Report 28.12.2026 (öffentlicher Teil: Sett S,
# Rek'Sai und Fiora unter den vier bestbewerteten, Vex A, Irelia und Master Yi B; Kai'Sa, Ornn,
# Riven aus D heraus) und Tierliste 02.12.; ergänzt um Turniersiege: Kennen gewinnt RC Las Vegas
# und Qingdao (1.240 Spieler), Nasus Showdown Mexico City (519), Azir $9K Anniversary.
# Abbildung: S/A → 1, B und starke Turnierergebnisse → 2, C → 3.
TIERS = {
  'The Boss': 1, 'Void Burrower': 1, 'Grand Duelist': 1, 'Gloomist': 1, 'Heart of the Tempest': 1,
  'Blade Dancer': 2, 'Wuju Bladesman, Starter': 2, 'Curator of the Sands': 2, 'Emperor of the Sands': 2,
  'Bashful Bloom': 2, 'Scorn of the Moon': 2,
  'Daughter of the Void': 3, 'Fire Below the Mountain': 3, 'The Exile': 3, "Agony's Embrace": 3, 'Pridestalker': 3,
}
for k in TIERS: assert k.lower() in legends, k
json.dump(dict(
  updated='2027-01-01',
  tiers=dict(source='riftbound.gg Meta-Report (nach dem Bann) + Turniersiege', date='2026-12-28',
             legends={legends[k.lower()]['fullName']: t for k, t in TIERS.items()}),
  note='Kernlisten aus Top-8- und Best-Of-Decks der Regional Qualifiers der Vendetta-Saison (Utrecht, Barcelona, Singapur, Sydney, Hartford, Vancouver, Atlanta, Los Angeles) und Turniere nach dem Bann vom 18.09. (RQ Los Angeles: Rengar, Irelia, Azir; Kennen: Convergence #3). Aus öffentlich einsehbaren Turnierberichten übernommen und gegen die offizielle Kartendatenbank, die Domain-Identität der Legende und die Bannliste vom 18.09.2026 geprüft. Listen nach dem Bann zählen doppelt. Teils unvollständig; Sideboards nicht enthalten. Seit Radiance (23.10.) zählen diese Vendetta-Listen nur noch ein Viertel – wo es genug Radiance-Decks gibt, ist die Community-Kernliste das Vorbild. Nach dem Bann vom 23.11. (volle Listen mit Schlachtfeldern, Runen und Sideboard, scripts/lists): Regional Open Qingdao (06.12., 1.240 Spieler), Showdown Budapest (29.11., 545), Showdown Manila (29.11., 513), $9K Anniversary Top 16 (29.11., 171, online). Radiance-Listen von vor dem Bann zählen nur noch 0,4. Frühere Radiance-Turnierlisten: Regional Championship Europe (08.11., 315 Spieler), Showdown Orlando (01.11., 556 Spieler), LDXP Sacramento Showdown (26.10., 755 Spieler) und Runes & Rift Open #25 (18.10., 22 Spieler).',
  decks=out), open(os.path.join(ROOT, 'data/meta.json'),'w'), ensure_ascii=False, indent=1)
