// Team colors for the team look: a main color and, for some, a second one, six hex digits each.
// Generated from the provider's recorded team lists (Nov 14, 2026), the maintainer's list of national teams and
// clubs, and hand-written corrections where the provider's kit colors mislead; a color the provider uses as a
// placeholder is not a team's color, and a team with no other is left out. Plain color values only: no crest, kit or logo.
// Added on Jan 2, 2027: MLS's clubs, from the provider's two colors (a second one corrected where the club describes
// itself by another or, for San Diego, wears another; and of a black and a brighter color the brighter one first: a fan
// in black is lost on the stadium's stand), and the Uruguayan clubs the provider has only placeholders for, from their
// shirts as Spanish Wikipedia describes them.
// And national teams' flags (`FLAG_COLORS`, plugin 0.10.0): each flag as two or three plain colors in the flag's
// order, for the stadium's scarf. Plain color values only: no crest, emblem or logo.

/** By the provider's team id (`espn:359`). */
export const TEAM_COLORS: Readonly<Record<string, readonly [string, string?]>> = {
  // fifa.world
  'espn:624': ['ffffff', '006233'], // Algeria
  'espn:202': ['75aadb', 'ffffff'], // Argentina
  'espn:628': ['ffcd00', '00843d'], // Australia
  'espn:474': ['ed2939', 'ffffff'], // Austria
  'espn:459': ['e30613', '000000'], // Belgium
  'espn:452': ['002395', 'fecb00'], // Bosnia-Herzegovina
  'espn:205': ['ffdf00', '009c3b'], // Brazil
  'espn:206': ['c5281c', 'ffffff'], // Canada
  'espn:2597': ['003893', 'cf2027'], // Cape Verde
  'espn:208': ['fcd116', '003893'], // Colombia
  'espn:2850': ['007fff', 'ce1021'], // Congo DR
  'espn:477': ['ff0000', 'ffffff'], // Croatia
  'espn:11678': ['002b7f', 'f9e814'], // Curaçao
  'espn:450': ['d7141a', '11457e'], // Czechia
  'espn:209': ['ffdd00', '034ea2'], // Ecuador
  'espn:2620': ['ce1126', 'ffffff'], // Egypt
  'espn:448': ['ffffff', '000040'], // England
  'espn:478': ['002395', 'ffffff'], // France
  'espn:481': ['ffffff', '000000'], // Germany
  'espn:4469': ['ffffff', '000000'], // Ghana
  'espn:2654': ['00209f', 'd21034'], // Haiti
  'espn:469': ['ffffff', 'da0000'], // Iran
  'espn:4375': ['007a3d', 'ce1126'], // Iraq
  'espn:4789': ['f77f00', 'ffffff'], // Ivory Coast
  'espn:627': ['000555', 'ffffff'], // Japan
  'espn:2917': ['ce1126', '007a3d'], // Jordan
  'espn:203': ['006847', 'ffffff'], // Mexico
  'espn:2869': ['c1272d', '006233'], // Morocco
  'espn:449': ['f36c21', 'ffffff'], // Netherlands
  'espn:2666': ['ffffff', '000000'], // New Zealand
  'espn:464': ['ba0c2f', '00205b'], // Norway
  'espn:2659': ['da121a', 'ffffff'], // Panama
  'espn:210': ['d52b1e', 'ffffff'], // Paraguay
  'espn:482': ['e42518', '006600'], // Portugal
  'espn:4398': ['8d1b3d', 'ffffff'], // Qatar
  'espn:655': ['006c35', 'ffffff'], // Saudi Arabia
  'espn:580': ['002b5c', 'ffffff'], // Scotland
  'espn:654': ['ffffff', '00853f'], // Senegal
  'espn:467': ['ffb81c', '007749'], // South Africa
  'espn:451': ['cd2e3a', '000000'], // South Korea
  'espn:164': ['aa151b', 'f1bf00'], // Spain
  'espn:466': ['fecc02', '006aa7'], // Sweden
  'espn:475': ['da291c', 'ffffff'], // Switzerland
  'espn:659': ['e70013', 'ffffff'], // Tunisia
  'espn:465': ['e30a17', 'ffffff'], // Türkiye
  'espn:660': ['ffffff', '002868'], // United States
  'espn:212': ['5eb6e4', '000000'], // Uruguay
  'espn:2570': ['0099b5', '1eb53a'], // Uzbekistan
  // uefa.nations
  'espn:585': ['e41e20', '000000'], // Albania
  'espn:587': ['e70000', '0000cd'], // Andorra
  'espn:579': ['de2400'], // Armenia
  'espn:581': ['2d4ab0'], // Azerbaijan
  'espn:583': ['e70000'], // Belarus
  'espn:462': ['ffffff', '00966e'], // Bulgaria
  'espn:445': ['195ccd'], // Cyprus
  'espn:479': ['c8102e', 'ffffff'], // Denmark
  'espn:444': ['195ccd'], // Estonia
  'espn:447': ['195ccd'], // Faroe Islands
  'espn:458': ['ffffff', '003580'], // Finland
  'espn:584': ['ffffff', 'ff0000'], // Georgia
  'espn:16721': ['de2918'], // Gibraltar
  'espn:455': ['0d5eaf', 'ffffff'], // Greece
  'espn:480': ['ce2939', '477050'], // Hungary
  'espn:470': ['02529c', 'dc1e35'], // Iceland
  'espn:461': ['0038b8', 'ffffff'], // Israel
  'espn:162': ['0066cc', 'ffffff'], // Italy
  'espn:2619': ['00abc2', 'ffec2d'], // Kazakhstan
  'espn:18272': ['0000cd', 'ffec00'], // Kosovo
  'espn:456': ['992242'], // Latvia
  'espn:589': ['0000cd', 'e70000'], // Liechtenstein
  'espn:460': ['ffe400', 'de2918'], // Lithuania
  'espn:582': ['e70000'], // Luxembourg
  'espn:453': ['de2400'], // Malta
  'espn:483': ['0046ae', 'ffd200'], // Moldova
  'espn:6775': ['e70000'], // Montenegro
  'espn:463': ['d20000', 'ffe600'], // North Macedonia
  'espn:586': ['006847', 'ffffff'], // Northern Ireland
  'espn:471': ['ffffff', 'dc143c'], // Poland
  'espn:476': ['169b62', 'ffffff'], // Republic of Ireland
  'espn:473': ['fcd116', '002b7f'], // Romania
  'espn:588': ['00bfff'], // San Marino
  'espn:6757': ['c6363c', 'ffffff'], // Serbia
  'espn:468': ['0b4ea2', 'ee1c25'], // Slovakia
  'espn:472': ['ffffff', '005ce6'], // Slovenia
  'espn:457': ['ffd700', '0057b7'], // Ukraine
  'espn:578': ['d30731', 'ffffff'], // Wales
  // conmebol.america
  'espn:204': ['007934', 'ffffff'], // Bolivia
  'espn:207': ['d52b1e', '0039a6'], // Chile
  'espn:214': ['ce1126', '002b7f'], // Costa Rica
  'espn:1038': ['fed100', '009b3a'], // Jamaica
  'espn:211': ['ffffff', 'd91023'], // Peru
  'espn:213': ['722f37', 'ffffff'], // Venezuela
  // concacaf.nations.league
  'espn:8942': ['012169', 'ff9900'], // Anguilla
  'espn:2638': ['c8102e'], // Antigua and Barbuda
  'espn:2642': ['418fde', 'fbe122'], // Aruba
  'espn:2640': ['00a9ce', 'fdda25'], // Bahamas
  'espn:2637': ['00267f', 'ffc726'], // Barbados
  'espn:2641': ['d90f19', '171696'], // Belize
  'espn:2643': ['c8102e', '0033a0'], // Bermuda
  'espn:2644': ['0033a0', 'c8102e'], // British Virgin Islands
  'espn:2646': ['ff0000', '0033a0'], // Cayman Islands
  'espn:2647': ['002a8f', 'cf142b'], // Cuba
  'espn:13582': ['32ad42'], // Dominica
  'espn:2649': ['002d62', 'ce1127'], // Dominican Republic
  'espn:2650': ['0f47af', 'ffffff'], // El Salvador
  'espn:10532': ['d20300', '0033a0'], // French Guiana
  'espn:2651': ['ef3340', '009739'], // Grenada
  'espn:7657': ['509e2f', 'fff200'], // Guadeloupe
  'espn:2652': ['ffffff', '4997d0'], // Guatemala
  'espn:2653': ['fff200', '22b14c'], // Guyana
  'espn:215': ['ffffff', '0073cf'], // Honduras
  'espn:2728': ['0537e4'], // Martinique
  'espn:2655': ['012169', 'c8102e'], // Montserrat
  'espn:2658': ['0067c6', 'ffffff'], // Nicaragua
  'espn:11766': ['0537e4'], // Puerto Rico
  'espn:2662': ['228b22'], // St. Kitts and Nevis
  'espn:2661': ['0077c8', 'ffd100'], // St. Lucia
  'espn:10596': ['0033a0'], // St. Martin
  'espn:13584': ['32ad42'], // St. Vincent and the Grenadines
  'espn:2664': ['377e3f', 'b40a2d'], // Suriname
  'espn:2627': ['da1a35', '000000'], // Trinidad and Tobago
  'espn:2665': ['000080', 'ffd700'], // Turks and Caicos Islands
  'espn:2645': ['0033a0'], // US Virgin Islands
  // eng.1
  'espn:349': ['da291c', '000000'], // AFC Bournemouth
  'espn:359': ['ef0107', 'ffffff'], // Arsenal
  'espn:362': ['670e36', '95bfe5'], // Aston Villa
  'espn:337': ['e30613', 'ffffff'], // Brentford
  'espn:331': ['0057b8', 'ffffff'], // Brighton & Hove Albion
  'espn:363': ['034694', 'ffffff'], // Chelsea
  'espn:388': ['87cced'], // Coventry City
  'espn:384': ['1b458f', 'c4122e'], // Crystal Palace
  'espn:368': ['003399', 'ffffff'], // Everton
  'espn:370': ['ffffff', '000000'], // Fulham
  'espn:306': ['f5a12d'], // Hull City
  'espn:373': ['0044a9', 'ffffff'], // Ipswich Town
  'espn:357': ['ffffff', 'ffcd00'], // Leeds United
  'espn:364': ['c8102e', 'ffffff'], // Liverpool
  'espn:382': ['6cabdd', 'ffffff'], // Manchester City
  'espn:360': ['da291c', 'ffffff'], // Manchester United
  'espn:361': ['241f20', 'ffffff'], // Newcastle United
  'espn:393': ['dd0000', 'ffffff'], // Nottingham Forest
  'espn:366': ['eb172b', 'ffffff'], // Sunderland
  'espn:367': ['ffffff', '132257'], // Tottenham Hotspur
  // esp.1
  'espn:96': ['00529f', 'ffffff'], // Alavés
  'espn:93': ['ee2523', 'ffffff'], // Athletic Club
  'espn:1068': ['cb3524', 'ffffff'], // Atlético Madrid
  'espn:83': ['004d98', 'a50044'], // Barcelona
  'espn:85': ['8ac3ee', 'ffffff'], // Celta Vigo
  'espn:90': ['3366cc'], // Deportivo
  'espn:3751': ['ffffff', '006633'], // Elche
  'espn:88': ['007fc8', 'ffffff'], // Espanyol
  'espn:2922': ['005999', 'ffffff'], // Getafe
  'espn:1538': ['004d98', 'a50044'], // Levante
  'espn:99': ['b9e8f0', 'd19ca4'], // Málaga
  'espn:97': ['d91a21', '0a346f'], // Osasuna
  'espn:87': ['3b8c2a'], // Racing Santander
  'espn:101': ['ffffff', 'e53027'], // Rayo Vallecano
  'espn:244': ['0bb363', 'ffffff'], // Real Betis
  'espn:86': ['ffffff', 'febe10'], // Real Madrid
  'espn:89': ['0067b1', 'ffffff'], // Real Sociedad
  'espn:243': ['ffffff', 'd4021d'], // Sevilla
  'espn:94': ['ffffff', '000000'], // Valencia
  'espn:102': ['ffe667', '005187'], // Villarreal
  // ita.1
  'espn:103': ['fb090b', '000000'], // AC Milan
  'espn:104': ['8e1f2f', 'f0bc42'], // AS Roma
  'espn:105': ['1e71b8', '000000'], // Atalanta
  'espn:107': ['1a2f48', 'a21c26'], // Bologna
  'espn:2925': ['a50034', '002350'], // Cagliari
  'espn:2572': ['005ca9', 'ffffff'], // Como
  'espn:109': ['482e92', 'ffffff'], // Fiorentina
  'espn:4057': ['facf08'], // Frosinone
  'espn:3263': ['ad1919', '002b49'], // Genoa
  'espn:110': ['010e80', '000000'], // Internazionale
  'espn:111': ['000000', 'ffffff'], // Juventus
  'espn:112': ['87d8f7', 'ffffff'], // Lazio
  'espn:113': ['ffed00', 'e30613'], // Lecce
  'espn:4007': ['e30613', 'ffffff'], // Monza
  'espn:114': ['12a0d7', 'ffffff'], // Napoli
  'espn:115': ['ffffff', '000000'], // Parma
  'espn:3997': ['0fa653'], // Sassuolo
  'espn:239': ['8a1e03', 'ffffff'], // Torino
  'espn:118': ['000000', 'ffffff'], // Udinese
  'espn:17530': ['000000', 'ff6600'], // Venezia
  // ger.1
  'espn:598': ['eb1923', 'ffffff'], // 1. FC Union Berlin
  'espn:131': ['e32221', '000000'], // Bayer Leverkusen
  'espn:132': ['dc052d', 'ffffff'], // Bayern Munich
  'espn:124': ['fde100', '000000'], // Borussia Dortmund
  'espn:268': ['ffffff', '000000'], // Borussia Mönchengladbach
  'espn:125': ['e1000f', '000000'], // Eintracht Frankfurt
  'espn:3841': ['ffffff', 'ba3733'], // FC Augsburg
  'espn:122': ['ffffff', 'ed1c24'], // FC Cologne
  'espn:127': ['ffffff', '005ca9'], // Hamburg SV
  'espn:2950': ['c3141e', 'ffffff'], // Mainz
  'espn:11420': ['ffffff', 'dd0741'], // RB Leipzig
  'espn:126': ['000000', 'e2001a'], // SC Freiburg
  'espn:3307': ['0000dd'], // SC Paderborn 07
  'espn:10388': ['2d2d2d'], // SV Elversberg
  'espn:133': ['004d9d'], // Schalke 04
  'espn:7911': ['1961b5', 'ffffff'], // TSG Hoffenheim
  'espn:134': ['ffffff', 'e32219'], // VfB Stuttgart
  'espn:137': ['1d9053', 'ffffff'], // Werder Bremen
  // mex.1
  'espn:227': ['fcee21', '00285e'], // América
  'espn:226': ['022789'], // Atlante
  'espn:216': ['e30613', '000000'], // Atlas
  'espn:15720': ['d3122a', 'ffffff'], // Atlético de San Luis
  'espn:218': ['00529b', 'ffffff'], // Cruz Azul
  'espn:17851': ['78be20', '000000'], // FC Juárez
  'espn:219': ['ce1126', 'ffffff'], // Guadalajara
  'espn:228': ['006847', 'ffffff'], // León
  'espn:220': ['0a2240', 'ffffff'], // Monterrey
  'espn:229': ['e30613', 'ffffff'], // Necaxa
  'espn:234': ['002b5c', 'ffffff'], // Pachuca
  'espn:231': ['ffffff', '004b93'], // Puebla
  'espn:233': ['002b49', 'b59410'], // Pumas UNAM
  'espn:222': ['004b93', '000000'], // Querétaro
  'espn:225': ['007a33', 'ffffff'], // Santos
  'espn:232': ['fdb913', '003b70'], // Tigres UANL
  'espn:10125': ['e30613', '000000'], // Tijuana
  'espn:223': ['c8102e', 'ffffff'], // Toluca
  // uefa.champions
  'espn:887': ['ffd200'], // AEK Athens
  'espn:2980': ['fcee33'], // Bodo/Glimt
  'espn:570': ['005ca9', '000000'], // Club Brugge
  'espn:437': ['00428c', 'ffffff'], // FC Porto
  'espn:436': ['ffed00', '00205b'], // Fenerbahce
  'espn:142': ['e30613', 'ffffff'], // Feyenoord Rotterdam
  'espn:432': ['a90432', 'fdb912'], // Galatasaray
  'espn:4411': ['2d2d2d'], // LASK Linz
  'espn:175': ['e91514', '004c37'], // Lens
  'espn:166': ['e01e13', '242e5c'], // Lille
  'espn:148': ['ed1c24', 'ffffff'], // PSV Eindhoven
  'espn:160': ['004170', 'da291c'], // Paris Saint-Germain
  'espn:21922': ['2d2d2d'], // Sabah FK
  'espn:493': ['f26522', '000000'], // Shakhtar Donetsk
  'espn:494': ['e30613', 'ffffff'], // Slavia Prague
  'espn:521': ['81c0ff'], // Slovan Bratislava
  'espn:2250': ['008057', 'ffffff'], // Sporting CP
  'espn:510': ['000080'], // Viking FK
  // usa.1 (its other nine clubs are under concacaf.champions)
  'espn:18418': ['9d2235', 'aa9767'], // Atlanta United FC
  'espn:20906': ['00b140', '000000'], // Austin FC
  'espn:9720': ['003da6', '000000'], // CF Montréal
  'espn:21300': ['0085ca', '000000'], // Charlotte FC
  'espn:182': ['ff0000', '7ccdef'], // Chicago Fire FC
  'espn:184': ['8a2432', '8ab7e9'], // Colorado Rapids
  'espn:183': ['fedd00', '000000'], // Columbus Crew
  'espn:193': ['d61018', '000000'], // D.C. United
  'espn:185': ['c6093b', '001f5b'], // FC Dallas
  'espn:6077': ['ff6b00', '101820'], // Houston Dynamo FC
  'espn:17362': ['9bcde4', '000000'], // Minnesota United FC
  'espn:189': ['022166', 'ce0e2d'], // New England Revolution
  'espn:17606': ['9fd2ff', '000229'], // New York City FC
  'espn:12011': ['60269e', 'f0d283'], // Orlando City SC
  'espn:9723': ['2c5234', 'c99700'], // Portland Timbers
  'espn:4771': ['a32035', '013a81'], // Real Salt Lake
  'espn:190': ['ba0c2f', 'ffc72c'], // Red Bull New York
  'espn:191': ['003da6', '000000'], // San Jose Earthquakes
  'espn:186': ['a7c6ed', '0a2240'], // Sporting Kansas City
  'espn:21812': ['ec1458', '001544'], // St. Louis CITY SC
  'espn:7318': ['aa182c', 'ffffff'], // Toronto FC
  // uru.1
  'espn:21403': ['e30613', '003399'], // Albion FC
  'espn:9999': ['e30613', '006633'], // Boston River
  'espn:131688': ['e30613', 'ffffff'], // Central Español Fútbol Club
  'espn:5490': ['87ceeb', 'ffffff'], // Cerro
  'espn:9902': ['003399', 'ffffff'], // Cerro Largo
  'espn:134287': ['006633', 'e30613'], // Colón FC
  'espn:4817': ['ffffff', '000000'], // Danubio
  'espn:1007': ['5e2a84', 'ffffff'], // Defensor Sporting
  'espn:10000': ['e30613', '006633'], // Deportivo Maldonado
  'espn:8416': ['003399', 'ffffff'], // Juventud
  'espn:5492': ['000000', '003399'], // Liverpool
  'espn:19002': ['6cabdd', 'ffffff'], // Montevideo City Torque
  'espn:5501': ['000000', 'ffffff'], // Montevideo Wanderers
  'espn:2684': ['ffffff', '003399'], // Nacional
  'espn:2683': ['fdb913', '000000'], // Peñarol
  'espn:5495': ['ffffff', '006633'], // Plaza Colonia
  'espn:6866': ['e30613', 'fdb913'], // Progreso
  'espn:9903': ['006847', 'ffffff'], // Racing (Montevideo)
  'espn:5497': ['e30613', 'ffffff'], // Rentistas
  // conmebol.libertadores
  'espn:19425': ['ff0000'], // Always Ready
  'espn:3': ['e30613', 'ffffff'], // Argentinos Juniors
  'espn:4815': ['e30613', 'ffffff'], // Atlético Junior
  'espn:9967': ['0093ec'], // Bahia
  'espn:2686': ['ffdd00', '000000'], // Barcelona SC
  'espn:5': ['003b7a', 'f3b229'], // Boca Juniors
  'espn:2681': ['5eb6e4', 'ffffff'], // Bolívar
  'espn:6086': ['000000', 'ffffff'], // Botafogo
  'espn:6037': ['000169', '753000'], // Carabobo
  'espn:2671': ['002d72', 'ce1126'], // Cerro Porteño
  'espn:8186': ['fbe805'], // Coquimbo Unido
  'espn:874': ['ffffff', '000000'], // Corinthians
  'espn:2022': ['003399', 'ffffff'], // Cruzeiro
  'espn:5489': ['5b0528'], // Deportes Tolima
  'espn:17090': ['fc4401'], // Deportivo La Guaira
  'espn:4818': ['f8dd00'], // Deportivo Táchira
  'espn:8': ['e30613', 'ffffff'], // Estudiantes de La Plata
  'espn:819': ['c52613', '000000'], // Flamengo
  'espn:3445': ['870a28', '00613c'], // Fluminense
  'espn:4134': ['023396'], // Huachipato
  'espn:2690': ['d70000'], // Independiente Medellín
  'espn:9744': ['000061'], // Independiente Rivadavia
  'espn:5488': ['e33439'], // Independiente Santa Fe
  'espn:17086': ['000000', '005ca9'], // Independiente del Valle
  'espn:12': ['9f0000'], // Lanús
  'espn:2670': ['000000', 'ffffff'], // Libertad
  'espn:4816': ['ffffff', '002b5c'], // Liga de Quito
  'espn:9169': ['fedc00', '417505'], // Mirassol
  'espn:6072': ['517ab7'], // O'Higgins
  'espn:2029': ['006437', 'ffffff'], // Palmeiras
  'espn:17': ['ffff00'], // Rosario Central
  'espn:2673': ['5eb6e4', 'ffffff'], // Sporting Cristal
  'espn:885': ['0a4f8d'], // Universidad Católica
  'espn:2685': ['f5f0dc', '800000'], // Universitario
  // concacaf.champions
  'espn:2057': ['e30613', '000000'], // Alajuelense
  'espn:18267': ['f05323', '263b80'], // FC Cincinnati
  'espn:20232': ['f7b5cd', '231f20'], // Inter Miami CF
  'espn:187': ['ffffff', '00245d'], // LA Galaxy
  'espn:18966': ['000000', 'c39e6d'], // LAFC
  'espn:131587': ['ece83a', '003087'], // Mount Pleasant FA
  'espn:18986': ['ece83a', '1f1646'], // Nashville SC
  'espn:10739': ['e0d0a6', '051f31'], // Philadelphia Union
  'espn:22529': ['f89e1a', '02152b'], // San Diego FC
  'espn:9726': ['5d9741', '005595'], // Seattle Sounders FC
  'espn:9727': ['00245e', '9dc2ea'], // Vancouver Whitecaps
  // fifa.cwc
  'espn:10207': ['da121a', 'ffffff'], // Al Ahly
  'espn:7128': ['4b286d', 'ffffff'], // Al Ain
  'espn:929': ['0033a0', 'ffffff'], // Al Hilal
  'espn:7279': ['002b5c', 'ffffff'], // Auckland City
  'espn:1929': ['e30613', 'ffffff'], // Benfica
  'espn:8377': ['e30613', 'ffcc00'], // Esperance Sportive de Tunis
  'espn:7084': ['ffcc00', '006847'], // Mamelodi Sundowns
  'espn:2790': ['ffffff', 'dd0741'], // RB Salzburg
  'espn:16': ['ffffff', 'e21a22'], // River Plate
  'espn:7120': ['004b93', 'fdb913'], // Ulsan HD
  'espn:3385': ['e60012', 'ffffff'], // Urawa Red Diamonds
  'espn:8625': ['e30613', 'ffffff'], // Wydad AC
}

/** The World Cup's nations by their code, for a pin that carries no id (the bundled roster's). */
export const NATION_IDS: Readonly<Record<string, string>> = {
  ALG: 'espn:624',
  ARG: 'espn:202',
  AUS: 'espn:628',
  AUT: 'espn:474',
  BEL: 'espn:459',
  BIH: 'espn:452',
  BRA: 'espn:205',
  CAN: 'espn:206',
  CIV: 'espn:4789',
  COD: 'espn:2850',
  COL: 'espn:208',
  CPV: 'espn:2597',
  CRO: 'espn:477',
  CUW: 'espn:11678',
  CZE: 'espn:450',
  ECU: 'espn:209',
  EGY: 'espn:2620',
  ENG: 'espn:448',
  ESP: 'espn:164',
  FRA: 'espn:478',
  GER: 'espn:481',
  GHA: 'espn:4469',
  HAI: 'espn:2654',
  IRN: 'espn:469',
  IRQ: 'espn:4375',
  JOR: 'espn:2917',
  JPN: 'espn:627',
  KOR: 'espn:451',
  KSA: 'espn:655',
  MAR: 'espn:2869',
  MEX: 'espn:203',
  NED: 'espn:449',
  NOR: 'espn:464',
  NZL: 'espn:2666',
  PAN: 'espn:2659',
  PAR: 'espn:210',
  POR: 'espn:482',
  QAT: 'espn:4398',
  RSA: 'espn:467',
  SCO: 'espn:580',
  SEN: 'espn:654',
  SUI: 'espn:475',
  SWE: 'espn:466',
  TUN: 'espn:659',
  TUR: 'espn:465',
  URU: 'espn:212',
  USA: 'espn:660',
  UZB: 'espn:2570',
}

/**
 * A national team's flag as two or three plain colors in the flag's order, six lower-case hex digits each, by the
 * provider's team id: a flag of vertical stripes left to right, one of horizontal stripes top to bottom, any other
 * the field first, then its one or two most prominent colors. The stadium's scarf is drawn in them, as plain stripes.
 * Plain color values only: no crest, emblem or logo. No club has a row, and neither has a nation whose flag is not
 * agreed or that core lists as flagless (Northern Ireland): their scarf stays the team's two colors.
 */
export const FLAG_COLORS: Readonly<Record<string, readonly [string, string, string?]>> = {
  'espn:624': ['006233', 'ffffff', 'd21034'], // Algeria
  'espn:202': ['74acdf', 'ffffff', '74acdf'], // Argentina
  'espn:628': ['012169', 'ffffff', 'c8102e'], // Australia
  'espn:474': ['ed2939', 'ffffff', 'ed2939'], // Austria
  'espn:459': ['000000', 'fdda24', 'ef3340'], // Belgium
  'espn:452': ['002395', 'fecb00', 'ffffff'], // Bosnia-Herzegovina
  'espn:205': ['009c3b', 'ffdf00', '002776'], // Brazil
  'espn:206': ['ff0000', 'ffffff', 'ff0000'], // Canada
  'espn:2597': ['003893', 'ffffff', 'cf2027'], // Cape Verde
  'espn:208': ['fcd116', '003893', 'ce1126'], // Colombia
  'espn:2850': ['007fff', 'f7d618', 'ce1021'], // Congo DR
  'espn:477': ['ff0000', 'ffffff', '171796'], // Croatia
  'espn:11678': ['002b7f', 'f9e814'], // Curaçao
  'espn:450': ['ffffff', 'd7141a', '11457e'], // Czechia
  'espn:209': ['ffdd00', '034ea2', 'ed1c24'], // Ecuador
  'espn:2620': ['ce1126', 'ffffff', '000000'], // Egypt
  'espn:448': ['ffffff', 'ce1124', 'ffffff'], // England
  'espn:478': ['0055a4', 'ffffff', 'ef4135'], // France
  'espn:481': ['000000', 'dd0000', 'ffce00'], // Germany
  'espn:4469': ['ce1126', 'fcd116', '006b3f'], // Ghana
  'espn:2654': ['00209f', 'd21034'], // Haiti
  'espn:469': ['239f40', 'ffffff', 'da0000'], // Iran
  'espn:4375': ['ce1126', 'ffffff', '000000'], // Iraq
  'espn:4789': ['f77f00', 'ffffff', '009e60'], // Ivory Coast
  'espn:627': ['ffffff', 'bc002d', 'ffffff'], // Japan
  'espn:2917': ['000000', 'ffffff', '007a3d'], // Jordan
  'espn:203': ['006847', 'ffffff', 'ce1126'], // Mexico
  'espn:2869': ['c1272d', '006233'], // Morocco
  'espn:449': ['ae1c28', 'ffffff', '21468b'], // Netherlands
  'espn:2666': ['012169', 'ffffff', 'c8102e'], // New Zealand
  'espn:464': ['ba0c2f', 'ffffff', '00205b'], // Norway
  'espn:2659': ['ffffff', 'da121a', '072357'], // Panama
  'espn:210': ['d52b1e', 'ffffff', '0038a8'], // Paraguay
  'espn:482': ['006600', 'ff0000'], // Portugal
  'espn:4398': ['ffffff', '8a1538'], // Qatar
  'espn:655': ['006c35', 'ffffff'], // Saudi Arabia
  'espn:580': ['005eb8', 'ffffff'], // Scotland
  'espn:654': ['00853f', 'fdef42', 'e31b23'], // Senegal
  'espn:467': ['e03c31', '007749', '001489'], // South Africa
  'espn:451': ['ffffff', 'cd2e3a', '0047a0'], // South Korea
  'espn:164': ['aa151b', 'f1bf00', 'aa151b'], // Spain
  'espn:466': ['006aa7', 'fecc02'], // Sweden
  'espn:475': ['da291c', 'ffffff', 'da291c'], // Switzerland
  'espn:659': ['e70013', 'ffffff'], // Tunisia
  'espn:465': ['e30a17', 'ffffff'], // Türkiye
  'espn:660': ['b22234', 'ffffff', '3c3b6e'], // United States
  'espn:212': ['ffffff', '0038a8'], // Uruguay
  'espn:2570': ['0099b5', 'ffffff', '1eb53a'], // Uzbekistan
  'espn:585': ['e41e20', '000000'], // Albania
  'espn:587': ['0018a8', 'fedf00', 'd50032'], // Andorra
  'espn:579': ['d90012', '0033a0', 'f2a800'], // Armenia
  'espn:581': ['00b5e2', 'ef3340', '509e2f'], // Azerbaijan
  'espn:583': ['cf101a', '007c30'], // Belarus
  'espn:462': ['ffffff', '00966e', 'd62612'], // Bulgaria
  'espn:445': ['ffffff', 'd57800'], // Cyprus
  'espn:479': ['c8102e', 'ffffff'], // Denmark
  'espn:444': ['0072ce', '000000', 'ffffff'], // Estonia
  'espn:447': ['ffffff', 'ed2939', '0065bd'], // Faroe Islands
  'espn:458': ['ffffff', '003580'], // Finland
  'espn:584': ['ffffff', 'ff0000'], // Georgia
  'espn:16721': ['ffffff', 'da000c'], // Gibraltar
  'espn:455': ['0d5eaf', 'ffffff'], // Greece
  'espn:480': ['ce2939', 'ffffff', '477050'], // Hungary
  'espn:470': ['02529c', 'ffffff', 'dc1e35'], // Iceland
  'espn:461': ['ffffff', '0038b8'], // Israel
  'espn:162': ['009246', 'ffffff', 'ce2b37'], // Italy
  'espn:2619': ['00afca', 'fec50c'], // Kazakhstan
  'espn:18272': ['244aa5', 'd0a650', 'ffffff'], // Kosovo
  'espn:456': ['9e3039', 'ffffff', '9e3039'], // Latvia
  'espn:589': ['002b7f', 'ce1126'], // Liechtenstein
  'espn:460': ['fdb913', '006a44', 'c1272d'], // Lithuania
  'espn:582': ['ed2939', 'ffffff', '00a1de'], // Luxembourg
  'espn:453': ['ffffff', 'cf142b'], // Malta
  'espn:483': ['0046ae', 'ffd200', 'cc092f'], // Moldova
  'espn:6775': ['c40308', 'd4af3a'], // Montenegro
  'espn:463': ['d20000', 'ffe600'], // North Macedonia
  'espn:471': ['ffffff', 'dc143c'], // Poland
  'espn:476': ['169b62', 'ffffff', 'ff883e'], // Republic of Ireland
  'espn:473': ['002b7f', 'fcd116', 'ce1126'], // Romania
  'espn:588': ['ffffff', '5eb6e4'], // San Marino
  'espn:6757': ['c6363c', '0c4076', 'ffffff'], // Serbia
  'espn:468': ['ffffff', '0b4ea2', 'ee1c25'], // Slovakia
  'espn:472': ['ffffff', '005da4', 'ed1c24'], // Slovenia
  'espn:457': ['0057b7', 'ffd700'], // Ukraine
  'espn:578': ['ffffff', '00b140', 'c8102e'], // Wales
  'espn:204': ['d52b1e', 'f9e300', '007934'], // Bolivia
  'espn:207': ['ffffff', 'd52b1e', '0039a6'], // Chile
  'espn:214': ['002b7f', 'ffffff', 'ce1126'], // Costa Rica
  'espn:1038': ['009b3a', 'fed100', '000000'], // Jamaica
  'espn:211': ['d91023', 'ffffff', 'd91023'], // Peru
  'espn:213': ['ffcc00', '00247d', 'cf142b'], // Venezuela
  'espn:8942': ['012169', 'ffffff', 'c8102e'], // Anguilla
  'espn:2638': ['ce1126', '000000', '0072c6'], // Antigua and Barbuda
  'espn:2642': ['418fde', 'fbe122', 'c8102e'], // Aruba
  'espn:2640': ['00778b', 'ffc72c', '000000'], // Bahamas
  'espn:2637': ['00267f', 'ffc726', '00267f'], // Barbados
  'espn:2641': ['ce1126', '003f87', 'ce1126'], // Belize
  'espn:2643': ['c8102e', '012169', 'ffffff'], // Bermuda
  'espn:2644': ['012169', 'ffffff', 'c8102e'], // British Virgin Islands
  'espn:2646': ['012169', 'ffffff', 'c8102e'], // Cayman Islands
  'espn:2647': ['002a8f', 'ffffff', 'cf142b'], // Cuba
  'espn:13582': ['006b3f', 'fcd116', 'd41c30'], // Dominica
  'espn:2649': ['002d62', 'ffffff', 'ce1126'], // Dominican Republic
  'espn:2650': ['0f47af', 'ffffff', '0f47af'], // El Salvador
  'espn:2651': ['ce1126', 'fcd116', '007a5e'], // Grenada
  'espn:2652': ['4997d0', 'ffffff', '4997d0'], // Guatemala
  'espn:2653': ['009e49', 'fcd116', 'ce1126'], // Guyana
  'espn:215': ['00bce4', 'ffffff', '00bce4'], // Honduras
  'espn:2655': ['012169', 'ffffff', 'c8102e'], // Montserrat
  'espn:2658': ['0067c6', 'ffffff', '0067c6'], // Nicaragua
  'espn:11766': ['ed0000', 'ffffff', '0050f0'], // Puerto Rico
  'espn:2662': ['009e49', '000000', 'ce1126'], // St. Kitts and Nevis
  'espn:2661': ['65cfff', 'fcd116', '000000'], // St. Lucia
  'espn:13584': ['0072c6', 'fcd116', '009e60'], // St. Vincent and the Grenadines
  'espn:2664': ['377e3f', 'ffffff', 'b40a2d'], // Suriname
  'espn:2627': ['ce1126', 'ffffff', '000000'], // Trinidad and Tobago
  'espn:2665': ['012169', 'ffffff', 'c8102e'], // Turks and Caicos Islands
  'espn:2645': ['ffffff', 'f4c53d', '0f47af'], // US Virgin Islands
}
