import { roundAt } from './trust/match';
import type { Match } from './types';

/** Supported UI locales — same set as CLI/MCP `lang`. */
export type Lang = 'en' | 'es' | 'pt' | 'fr';

/** The four languages, in this order: the set {@link isLang} accepts. */
export const LANGS = Object.freeze(['en', 'es', 'pt', 'fr'] as const) satisfies readonly Lang[];

/**
 * Is this exactly one of the four languages? The ONE predicate the CLI's
 * `--lang` and `CLAUDINHO_LANG` and the MCP server's `CLAUDINHO_LANG` ask, so
 * the variable means the same thing to both: case-sensitive, nothing trimmed
 * or cut (`ES`, `es-MX` and ` es` are not languages here). A tool's `lang`
 * argument is read leniently instead, by {@link normalizeLang}.
 */
export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

const EN = {
  'bracket.title': 'Knockout bracket',
  'bracket.stageTitle': 'Knockout · {stage}',
  'bracket.degraded':
    'Live scores unavailable — bracket structure only, no confirmed advancement.',
  'bracket.standingsDegraded':
    'Live standings unavailable — group slots stay TBD until groups finish.',
  'bracket.treeFallback': 'Terminal too narrow for tree view — showing staged list.',
  'bracket.projected': '(proj.)',
  'bracket.invalidStage': 'Stage must be one of: R32, R16, QF, SF, 3P, F',
  'bracket.unknownStage': 'Unknown stage "{stage}". Use R32, R16, QF, SF, 3P, or F.',
  'bracket.slot.groupWinner': 'Group {group} winner',
  'bracket.slot.groupSecond': 'Group {group} 2nd',
  'bracket.slot.third': '3rd ({groups})',
  'bracket.slot.winner': '{stage} {n} winner',
  'bracket.slot.loser': '{stage} {n} loser',
  'bracket.slot.tbd': 'TBD',
  'live.data': 'Live data: {source}',
  'standings.unavailable': 'Live standings unavailable.',
  'standings.partial': 'Partial table — {n} rows could not be read.',
  'standings.incomplete': 'Some tables could not be read — this is not the whole competition.',
  'standings.none': 'No group "{group}".',
  'standings.empty': 'No standings available.',
  'competition.unsupported': 'Not available for this competition yet.',
  'competition.noBracket': 'This competition has no bracket.',
  'competition.noTable': 'This competition has no table.',
  'selection.flag': 'from the command line',
  'selection.request': 'from the request',
  'selection.env': 'from the environment',
  'selection.experimental': 'experimental',
  'selection.refused': 'Unknown competition "{value}".',
  'selection.suggest': 'Did you mean {aliases}?',
  'selection.or': '{a} or {b}',
  'selection.list': 'Aliases: {aliases}. Or an ESPN slug such as eng.1.',
  'selection.none': 'No competition chosen. Pick one: `claudinho follow premier-league` (`claudinho follow --list` shows all {n}).',
  'competition.none': 'No competition chosen: pass `competition` (an alias from `list_competitions`), or the user runs `claudinho follow <alias>`.',
  'team.roster': 'World Cup roster',
  'team.unknown': "No team called {team} in the competition's table, its team list or its fixtures over the next {days} days.",
  'team.unknownNation': "No team called {team} among the World Cup's nations.",
  'roster.incomplete': "The competition's roster could not be read whole, so {team} could not be resolved; if that is a code or part of a name, try the full name.",
  'edition.between': 'Between editions: the {label} edition ended on {date}.',
  'next.horizon': 'No fixture for {team} within the next {days} days.',
  'match.notFoundBetween': 'Not found between {from} and {to}: no match with id {id} in that span.',
  'next.noneRead': 'No fixture for {team} was read in this span.',
  'match.noneRead': 'No match with id {id} was read in this span.',
  'read.partial': 'Fixture data may be incomplete.',
  'read.partial.one': 'Fixture data may be incomplete ({n} provider record omitted).',
  'read.partial.other': 'Fixture data may be incomplete ({n} provider records omitted).',
  'live.noneRead': 'No match in play was read.',
  'today.noneRead': 'No fixture was read for {date}.',
  'today.unreached': "Couldn't reach the data provider — no fixtures confirmed for {date}.",
  'today.unserved.one': '{n} fixture shown from the bundled schedule; its live state is unconfirmed.',
  'today.unserved.other': '{n} fixtures shown from the bundled schedule; their live state is unconfirmed.',
  // The next match day an empty today or live points at (ahead.ts): the
  // answer's own text, never a verdict. No dash in the copy.
  'ahead.nextDay.one': 'Next match day: {day}, {n} match.',
  'ahead.nextDay.other': 'Next match day: {day}, {n} matches.',
  'ahead.nextDay.date': 'Next match day: {day}.',
  'ahead.see.one': 'See it: {command}',
  'ahead.see.other': 'See them: {command}',
  'ahead.see.day': 'See that day: {command}',
  'ahead.nextKickoff': 'Next kickoff: {when}, {in}.',
  'ahead.horizon': 'Nothing scheduled in the next {days} days.',
  // A match line's tokens and a list's titles: ONE catalog for the CLI and
  // the MCP text. `status.ht`/`status.ft` are the CLI's compact column; the
  // MCP text says the words (`status.halfTime`/`status.fullTime`).
  'status.live': 'LIVE',
  'status.ht': 'HT',
  'status.ft': 'FT',
  'status.halfTime': 'half-time',
  'status.fullTime': 'full-time',
  'status.postponed': 'postponed',
  'status.cancelled': 'cancelled',
  // A timeline row's kind word (core `timelineRows`).
  'event.goal': 'Goal',
  'event.ownGoal': 'Own goal',
  'event.penalty': 'Penalty',
  'event.yellow': 'Yellow card',
  'event.red': 'Red card',
  'event.sub': 'Substitution',
  'live.title': 'Live now',
  'today.title': "Today's matches",
  'today.on': 'Matches',
  'today.onDate': 'Matches on {date}',
  'next.label': 'Next up for {team}',
  'next.in': 'in {countdown}',
  // A kickoff that has passed, where the countdown would say "in" (core `countdownPhrase`).
  'countdown.now': 'now',
  // The ambient line's syncing phrase (`claudinho ambient --json` alone; the
  // statusline's own `prompt` stays English).
  'ambient.syncing': 'live · syncing…',
  // The plugin's moment words, sent by `claudinho ambient --json` as `words`
  // (`{team}` a template the plugin fills with the record's own names). Each
  // at most 40 characters; `{team}` once in `moment.goalFor` and `moment.win`
  // and nowhere else, or the plugin falls back to its English words.
  'moment.goal': 'GOAL!',
  'moment.ownGoal': 'Own goal',
  'moment.ownGoalDetail': 'own goal',
  'moment.goalFor': 'Goal for {team}',
  'moment.goals': 'Goals',
  'moment.scoreUpdated': 'Score updated',
  'moment.penalties': 'Penalties',
  'moment.fullTime': 'Full time',
  'moment.win': '{team} win',
  'moment.draw': 'Draw',
  // A title that introduces the lines below it (the MCP text).
  heading: '{title}:',
  // A list's empty state and the outage lines: the CLI's sentences, the MCP
  // text's too (one catalog).
  'today.none': 'No matches scheduled for this date.',
  'live.none': 'No matches in play right now.',
  'live.degraded': "Live scores unavailable right now — couldn't reach the data provider.",
  'feed.degraded': 'Live scores unavailable — showing the bundled schedule.',
  'feed.earlierRecord': "Live state could not be refreshed — showing the provider's earlier record.",
  'next.none': 'No upcoming fixture found for {team}.',
  'match.none': 'No match found with id {id}.',
  'match.kickoff': 'Kickoff',
  // The MCP text's own sentences for these states (the CLI says `live.degraded`
  // there): they keep the team or the id the answer is about.
  'next.unreachable': "Couldn't reach the data provider — no upcoming fixture confirmed for {team}.",
  'match.unreachable': "Couldn't reach the data provider — match {id} could not be looked up.",
  'team.ambiguous': '"{query}" is ambiguous. Did you mean:',
  // The MCP's ambiguous answer: the question, then the candidates and its mark (French sets it off with a space).
  'team.ambiguousList': '{question} {teams}?',
  'stage.group': 'Group {group}',
  'stage.groupStage': 'Group stage',
  'stage.r32': 'Round of 32',
  'stage.r16': 'Round of 16',
  'stage.qf': 'Quarter-final',
  'stage.sf': 'Semi-final',
  'stage.3p': 'Third-place play-off',
  'stage.f': 'Final',
  'stage.friendly': 'Friendly',
  'stage.regular': 'League',
  'stage.league': 'League phase',
  'stage.po': 'Play-offs',
  'round.wild-card': 'Wild card',
  'round.round-one': 'Round One',
  'round.conference-semifinals': 'Conference semi-final',
  'round.conference-final': 'Conference final',
  'round.mls-cup': 'MLS Cup',
};

/**
 * Every locale must define exactly the EN key set — a missing or mistyped
 * es/pt/fr key fails `tsc` instead of silently rendering mid-sentence English
 * at runtime (the fallback in `t()` stays, but only for genuinely unknown keys).
 */
type Dict = Record<keyof typeof EN, string>;

const ES: Dict = {
  'bracket.title': 'Cuadro de eliminatorias',
  'bracket.stageTitle': 'Eliminatorias · {stage}',
  'bracket.degraded':
    'Marcadores en vivo no disponibles — solo estructura del cuadro, sin avances confirmados.',
  'bracket.standingsDegraded':
    'Tabla en vivo no disponible — los cupos de grupo siguen por definir hasta que terminen los grupos.',
  'bracket.treeFallback': 'Terminal demasiado estrecha para el árbol — mostrando lista por fase.',
  'bracket.projected': '(proy.)',
  'bracket.invalidStage': 'La fase debe ser una de: R32, R16, QF, SF, 3P, F',
  'bracket.unknownStage': 'Fase desconocida "{stage}". Usa R32, R16, QF, SF, 3P o F.',
  'bracket.slot.groupWinner': 'Ganador del grupo {group}',
  'bracket.slot.groupSecond': '2º del grupo {group}',
  'bracket.slot.third': '3º ({groups})',
  'bracket.slot.winner': 'Ganador {stage} {n}',
  'bracket.slot.loser': 'Perdedor {stage} {n}',
  'bracket.slot.tbd': 'Por definir',
  'live.data': 'Datos en vivo: {source}',
  'standings.unavailable': 'Tabla en vivo no disponible.',
  'standings.partial': 'Tabla parcial — no se pudieron leer {n} filas.',
  'standings.incomplete': 'No se pudieron leer algunas tablas — esta no es la competición completa.',
  'standings.none': 'No se encontró el grupo "{group}".',
  'standings.empty': 'No hay clasificación disponible.',
  'competition.unsupported': 'Aún no disponible para esta competición.',
  'competition.noBracket': 'Esta competición no tiene cuadro de eliminatorias.',
  'competition.noTable': 'Esta competición no tiene clasificación.',
  'selection.flag': 'desde la línea de comandos',
  'selection.request': 'desde la solicitud',
  'selection.env': 'desde el entorno',
  'selection.experimental': 'experimental',
  'selection.refused': 'Competición desconocida "{value}".',
  'selection.suggest': '¿Quisiste decir {aliases}?',
  'selection.or': '{a} o {b}',
  'selection.list': 'Alias: {aliases}. O un slug de ESPN como eng.1.',
  'selection.none': 'Ninguna competición elegida. Elige una: `claudinho follow premier-league` (`claudinho follow --list` muestra las {n}).',
  'competition.none': 'Ninguna competición elegida: pasa `competition` (un alias de `list_competitions`), o el usuario ejecuta `claudinho follow <alias>`.',
  'team.roster': 'Selecciones del Mundial',
  'team.unknown': 'Ningún equipo se llama {team} en la tabla de la competición, en su lista de equipos ni en sus partidos de los próximos {days} días.',
  'team.unknownNation': 'Ninguna selección se llama {team} entre las del Mundial.',
  'roster.incomplete': 'No se pudieron leer todos los equipos de la competición, así que no se pudo identificar a {team}; si es un código o parte del nombre, prueba con el nombre completo.',
  'edition.between': 'Entre ediciones: la edición {label} terminó el {date}.',
  'next.horizon': 'Ningún partido de {team} en los próximos {days} días.',
  'match.notFoundBetween': 'No se encontró entre {from} y {to}: ningún partido con id {id} en ese período.',
  'next.noneRead': 'No se leyó ningún partido de {team} en este período.',
  'match.noneRead': 'No se leyó ningún partido con id {id} en este período.',
  'read.partial': 'Los datos de los partidos pueden estar incompletos.',
  'read.partial.one': 'Los datos de los partidos pueden estar incompletos (se omitió {n} registro del proveedor).',
  'read.partial.other': 'Los datos de los partidos pueden estar incompletos (se omitieron {n} registros del proveedor).',
  'live.noneRead': 'No se leyó ningún partido en juego.',
  'today.noneRead': 'No se leyó ningún partido para el {date}.',
  'today.unreached': 'No se pudo contactar al proveedor de datos — ningún partido confirmado para el {date}.',
  'today.unserved.one': '{n} partido mostrado del calendario incluido; su estado en vivo no está confirmado.',
  'today.unserved.other': '{n} partidos mostrados del calendario incluido; su estado en vivo no está confirmado.',
  'ahead.nextDay.one': 'Próximo día con partidos: {day}, {n} partido.',
  'ahead.nextDay.other': 'Próximo día con partidos: {day}, {n} partidos.',
  'ahead.nextDay.date': 'Próximo día con partidos: {day}.',
  'ahead.see.one': 'Para verlo: {command}',
  'ahead.see.other': 'Para verlos: {command}',
  'ahead.see.day': 'Para ver ese día: {command}',
  'ahead.nextKickoff': 'Próximo partido: {when}, {in}.',
  'ahead.horizon': 'Nada programado en los próximos {days} días.',
  'status.live': 'EN VIVO',
  'status.ht': 'DESC',
  'status.ft': 'FIN',
  'status.halfTime': 'descanso',
  'status.fullTime': 'finalizado',
  'status.postponed': 'aplazado',
  'status.cancelled': 'cancelado',
  'event.goal': 'Gol',
  'event.ownGoal': 'Gol en contra',
  'event.penalty': 'Penal',
  'event.yellow': 'Tarjeta amarilla',
  'event.red': 'Tarjeta roja',
  'event.sub': 'Cambio',
  'live.title': 'En vivo',
  'today.title': 'Partidos de hoy',
  'today.on': 'Partidos',
  'today.onDate': 'Partidos del {date}',
  'next.label': 'Próximo partido de {team}',
  'next.in': 'en {countdown}',
  'countdown.now': 'ahora',
  'ambient.syncing': 'en vivo · sincronizando…',
  'moment.goal': '¡GOL!',
  'moment.ownGoal': 'Gol en contra',
  'moment.ownGoalDetail': 'gol en contra',
  'moment.goalFor': 'Gol de {team}',
  'moment.goals': 'Goles',
  'moment.scoreUpdated': 'Marcador corregido',
  'moment.penalties': 'Penales',
  'moment.fullTime': 'Final',
  'moment.win': 'Gana {team}',
  'moment.draw': 'Empate',
  heading: '{title}:',
  'today.none': 'No hay partidos para esta fecha.',
  'live.none': 'No hay partidos en juego ahora mismo.',
  'live.degraded': 'Marcadores en vivo no disponibles — no se pudo conectar con el proveedor de datos.',
  'feed.degraded': 'Marcadores en vivo no disponibles — mostrando el calendario.',
  'feed.earlierRecord': 'No se pudo actualizar el estado en vivo — se muestra el registro anterior del proveedor.',
  'next.none': 'No se encontró próximo partido para {team}.',
  'match.none': 'No se encontró partido con id {id}.',
  'match.kickoff': 'Inicio',
  'next.unreachable': 'No se pudo contactar al proveedor de datos — ningún próximo partido confirmado para {team}.',
  'match.unreachable': 'No se pudo contactar al proveedor de datos — no se pudo consultar el partido {id}.',
  'team.ambiguous': '"{query}" es ambiguo. ¿Quisiste decir:',
  'team.ambiguousList': '{question} {teams}?',
  'stage.group': 'Grupo {group}',
  'stage.groupStage': 'Fase de grupos',
  'stage.r32': 'Dieciseisavos de final',
  'stage.r16': 'Octavos de final',
  'stage.qf': 'Cuartos de final',
  'stage.sf': 'Semifinal',
  'stage.3p': 'Tercer puesto',
  'stage.f': 'Final',
  'stage.friendly': 'Amistoso',
  'stage.regular': 'Liga',
  'stage.league': 'Fase de liga',
  'stage.po': 'Play-offs',
  'round.wild-card': 'Wild card',
  'round.round-one': 'Primera ronda',
  'round.conference-semifinals': 'Semifinal de conferencia',
  'round.conference-final': 'Final de conferencia',
  'round.mls-cup': 'MLS Cup',
};

const PT: Dict = {
  'bracket.title': 'Chave do mata-mata',
  'bracket.stageTitle': 'Mata-mata · {stage}',
  'bracket.degraded':
    'Placar ao vivo indisponível — apenas a estrutura da chave, sem avanços confirmados.',
  'bracket.standingsDegraded':
    'Classificação ao vivo indisponível — vagas de grupo seguem a definir até o fim dos grupos.',
  'bracket.treeFallback': 'Terminal estreito demais para a árvore — mostrando lista por fase.',
  'bracket.projected': '(proj.)',
  'bracket.invalidStage': 'A fase deve ser uma de: R32, R16, QF, SF, 3P, F',
  'bracket.unknownStage': 'Fase desconhecida "{stage}". Use R32, R16, QF, SF, 3P ou F.',
  'bracket.slot.groupWinner': 'Vencedor do grupo {group}',
  'bracket.slot.groupSecond': '2.º do grupo {group}',
  'bracket.slot.third': '3.º ({groups})',
  'bracket.slot.winner': 'Vencedor {stage} {n}',
  'bracket.slot.loser': 'Perdedor {stage} {n}',
  'bracket.slot.tbd': 'A definir',
  'live.data': 'Dados ao vivo: {source}',
  'standings.unavailable': 'Classificação ao vivo indisponível.',
  'standings.partial': 'Tabela parcial — {n} linhas não puderam ser lidas.',
  'standings.incomplete': 'Algumas tabelas não puderam ser lidas — esta não é a competição completa.',
  'standings.none': 'Grupo "{group}" não encontrado.',
  'standings.empty': 'Não há classificação disponível.',
  'competition.unsupported': 'Ainda não disponível para esta competição.',
  'competition.noBracket': 'Esta competição não tem chave de mata-mata.',
  'competition.noTable': 'Esta competição não tem classificação.',
  'selection.flag': 'da linha de comando',
  'selection.request': 'da solicitação',
  'selection.env': 'do ambiente',
  'selection.experimental': 'experimental',
  'selection.refused': 'Competição desconhecida "{value}".',
  'selection.suggest': 'Você quis dizer {aliases}?',
  'selection.or': '{a} ou {b}',
  'selection.list': 'Aliases: {aliases}. Ou um slug da ESPN como eng.1.',
  'selection.none': 'Nenhuma competição escolhida. Escolha uma: `claudinho follow premier-league` (`claudinho follow --list` mostra as {n}).',
  'competition.none': 'Nenhuma competição escolhida: passe `competition` (um alias de `list_competitions`), ou o usuário executa `claudinho follow <alias>`.',
  'team.roster': 'Seleções da Copa do Mundo',
  'team.unknown': 'Nenhum time chamado {team} na tabela da competição, na sua lista de times nem nos seus jogos dos próximos {days} dias.',
  'team.unknownNation': 'Nenhuma seleção chamada {team} entre as da Copa do Mundo.',
  'roster.incomplete': 'Não foi possível ler todos os times da competição, então {team} não pôde ser identificado; se for um código ou parte do nome, tente o nome completo.',
  'edition.between': 'Entre edições: a edição {label} terminou em {date}.',
  'next.horizon': 'Nenhum jogo de {team} nos próximos {days} dias.',
  'match.notFoundBetween': 'Não encontrado entre {from} e {to}: nenhum jogo com id {id} nesse período.',
  'next.noneRead': 'Nenhum jogo de {team} foi lido neste período.',
  'match.noneRead': 'Nenhum jogo com id {id} foi lido neste período.',
  'read.partial': 'Os dados dos jogos podem estar incompletos.',
  'read.partial.one': 'Os dados dos jogos podem estar incompletos ({n} registro do provedor omitido).',
  'read.partial.other': 'Os dados dos jogos podem estar incompletos ({n} registros do provedor omitidos).',
  'live.noneRead': 'Nenhum jogo em andamento foi lido.',
  'today.noneRead': 'Nenhum jogo foi lido para {date}.',
  'today.unreached': 'Não foi possível contatar o provedor de dados — nenhum jogo confirmado para {date}.',
  'today.unserved.one': '{n} jogo exibido do calendário incluído; seu estado ao vivo não foi confirmado.',
  'today.unserved.other': '{n} jogos exibidos do calendário incluído; o estado ao vivo deles não foi confirmado.',
  'ahead.nextDay.one': 'Próximo dia com jogos: {day}, {n} jogo.',
  'ahead.nextDay.other': 'Próximo dia com jogos: {day}, {n} jogos.',
  'ahead.nextDay.date': 'Próximo dia com jogos: {day}.',
  'ahead.see.one': 'Para vê-lo: {command}',
  'ahead.see.other': 'Para vê-los: {command}',
  'ahead.see.day': 'Para ver esse dia: {command}',
  'ahead.nextKickoff': 'Próximo jogo: {when}, {in}.',
  'ahead.horizon': 'Nada marcado nos próximos {days} dias.',
  'status.live': 'AO VIVO',
  'status.ht': 'INT',
  'status.ft': 'FIM',
  'status.halfTime': 'intervalo',
  'status.fullTime': 'encerrado',
  'status.postponed': 'adiado',
  'status.cancelled': 'cancelado',
  'event.goal': 'Gol',
  'event.ownGoal': 'Gol contra',
  'event.penalty': 'Pênalti',
  'event.yellow': 'Cartão amarelo',
  'event.red': 'Cartão vermelho',
  'event.sub': 'Substituição',
  'live.title': 'Ao vivo',
  'today.title': 'Jogos de hoje',
  'today.on': 'Jogos',
  'today.onDate': 'Jogos de {date}',
  'next.label': 'Próximo jogo de {team}',
  'next.in': 'em {countdown}',
  'countdown.now': 'agora',
  'ambient.syncing': 'ao vivo · sincronizando…',
  'moment.goal': 'GOL!',
  'moment.ownGoal': 'Gol contra',
  'moment.ownGoalDetail': 'gol contra',
  'moment.goalFor': 'Gol · {team}',
  'moment.goals': 'Gols',
  'moment.scoreUpdated': 'Placar corrigido',
  'moment.penalties': 'Pênaltis',
  'moment.fullTime': 'Fim de jogo',
  'moment.win': '{team} vence',
  'moment.draw': 'Empate',
  heading: '{title}:',
  'today.none': 'Nenhum jogo para esta data.',
  'live.none': 'Nenhum jogo em andamento agora.',
  'live.degraded': 'Placar ao vivo indisponível — não foi possível conectar ao provedor de dados.',
  'feed.degraded': 'Placar ao vivo indisponível — mostrando a tabela de jogos.',
  'feed.earlierRecord': 'Não foi possível atualizar o estado ao vivo — mostrando o registro anterior do provedor.',
  'next.none': 'Nenhum próximo jogo encontrado para {team}.',
  'match.none': 'Nenhum jogo encontrado com id {id}.',
  'match.kickoff': 'Início',
  'next.unreachable': 'Não foi possível contatar o provedor de dados — nenhum próximo jogo confirmado para {team}.',
  'match.unreachable': 'Não foi possível contatar o provedor de dados — o jogo {id} não pôde ser consultado.',
  'team.ambiguous': '"{query}" é ambíguo. Você quis dizer:',
  'team.ambiguousList': '{question} {teams}?',
  'stage.group': 'Grupo {group}',
  'stage.groupStage': 'Fase de grupos',
  'stage.r32': 'Fase de 32 equipes',
  'stage.r16': 'Oitavas de final',
  'stage.qf': 'Quartas de final',
  'stage.sf': 'Semifinal',
  'stage.3p': 'Disputa do 3.º lugar',
  'stage.f': 'Final',
  'stage.friendly': 'Amistoso',
  'stage.regular': 'Liga',
  'stage.league': 'Fase de liga',
  'stage.po': 'Play-offs',
  'round.wild-card': 'Wild card',
  'round.round-one': 'Primeira rodada',
  'round.conference-semifinals': 'Semifinal de conferência',
  'round.conference-final': 'Final de conferência',
  'round.mls-cup': 'MLS Cup',
};

const FR: Dict = {
  'bracket.title': 'Tableau à élimination directe',
  'bracket.stageTitle': 'Éliminatoires · {stage}',
  'bracket.degraded':
    'Scores en direct indisponibles — structure du tableau seulement, aucune qualification confirmée.',
  'bracket.standingsDegraded':
    'Classement en direct indisponible — les places de groupe restent à définir jusqu’à la fin des poules.',
  'bracket.treeFallback': 'Terminal trop étroit pour l’arbre — affichage par phase.',
  'bracket.projected': '(proj.)',
  'bracket.invalidStage': 'La phase doit être l’une de : R32, R16, QF, SF, 3P, F',
  'bracket.unknownStage': 'Phase inconnue « {stage} ». Utilisez R32, R16, QF, SF, 3P ou F.',
  'bracket.slot.groupWinner': 'Vainqueur du groupe {group}',
  'bracket.slot.groupSecond': '2e du groupe {group}',
  'bracket.slot.third': '3e ({groups})',
  'bracket.slot.winner': 'Vainqueur {stage} {n}',
  'bracket.slot.loser': 'Perdant {stage} {n}',
  'bracket.slot.tbd': 'À définir',
  'live.data': 'Données en direct : {source}',
  'standings.unavailable': 'Classement en direct indisponible.',
  'standings.partial': 'Classement partiel — {n} lignes n\'ont pas pu être lues.',
  'standings.incomplete': 'Certains classements n\'ont pas pu être lus — ce n\'est pas la compétition complète.',
  'standings.none': 'Groupe "{group}" introuvable.',
  'standings.empty': 'Aucun classement disponible.',
  'competition.unsupported': 'Pas encore disponible pour cette compétition.',
  'competition.noBracket': 'Cette compétition n’a pas de tableau à élimination directe.',
  'competition.noTable': 'Cette compétition n’a pas de classement.',
  'selection.flag': 'depuis la ligne de commande',
  'selection.request': 'depuis la requête',
  'selection.env': "depuis l'environnement",
  'selection.experimental': 'expérimental',
  'selection.refused': 'Compétition inconnue « {value} ».',
  'selection.suggest': 'Vouliez-vous dire {aliases} ?',
  'selection.or': '{a} ou {b}',
  'selection.list': 'Alias : {aliases}. Ou un slug ESPN comme eng.1.',
  'selection.none': 'Aucune compétition choisie. Choisissez-en une : `claudinho follow premier-league` (`claudinho follow --list` affiche les {n}).',
  'competition.none': 'Aucune compétition choisie : passez `competition` (un alias de `list_competitions`), ou l’utilisateur lance `claudinho follow <alias>`.',
  'team.roster': 'Sélections de la Coupe du monde',
  'team.unknown': 'Aucune équipe nommée {team} dans le classement de la compétition, dans sa liste d’équipes ni dans ses matchs des {days} prochains jours.',
  'team.unknownNation': 'Aucune nation nommée {team} parmi celles de la Coupe du monde.',
  'roster.incomplete': 'Impossible de lire toutes les équipes de la compétition : {team} n’a pas pu être identifié ; si c’est un code ou une partie du nom, essayez le nom complet.',
  'edition.between': 'Entre deux éditions : l’édition {label} s’est terminée le {date}.',
  'next.horizon': 'Aucun match pour {team} dans les {days} prochains jours.',
  'match.notFoundBetween': 'Introuvable entre le {from} et le {to} : aucun match avec l’id {id} sur cette période.',
  'next.noneRead': 'Aucun match de {team} n’a été lu sur cette période.',
  'match.noneRead': 'Aucun match avec l’id {id} n’a été lu sur cette période.',
  'read.partial': 'Les données des matchs peuvent être incomplètes.',
  'read.partial.one': 'Les données des matchs peuvent être incomplètes ({n} enregistrement du fournisseur omis).',
  'read.partial.other': 'Les données des matchs peuvent être incomplètes ({n} enregistrements du fournisseur omis).',
  'live.noneRead': 'Aucun match en cours n’a été lu.',
  'today.noneRead': 'Aucun match n’a été lu pour le {date}.',
  'today.unreached': 'Impossible de joindre le fournisseur de données — aucun match confirmé pour le {date}.',
  'today.unserved.one': '{n} match affiché depuis le calendrier intégré ; son état en direct n’est pas confirmé.',
  'today.unserved.other': '{n} matchs affichés depuis le calendrier intégré ; leur état en direct n’est pas confirmé.',
  'ahead.nextDay.one': 'Prochain jour de matchs : {day}, {n} match.',
  'ahead.nextDay.other': 'Prochain jour de matchs : {day}, {n} matchs.',
  'ahead.nextDay.date': 'Prochain jour de matchs : {day}.',
  'ahead.see.one': 'Pour le voir : {command}',
  'ahead.see.other': 'Pour les voir : {command}',
  'ahead.see.day': 'Pour voir ce jour : {command}',
  'ahead.nextKickoff': 'Prochain coup d’envoi : {when}, {in}.',
  'ahead.horizon': 'Rien de prévu dans les {days} prochains jours.',
  'status.live': 'DIRECT',
  'status.ht': 'MT',
  'status.ft': 'FIN',
  'status.halfTime': 'mi-temps',
  'status.fullTime': 'terminé',
  'status.postponed': 'reporté',
  'status.cancelled': 'annulé',
  'event.goal': 'But',
  'event.ownGoal': 'But contre son camp',
  'event.penalty': 'Penalty',
  'event.yellow': 'Carton jaune',
  'event.red': 'Carton rouge',
  'event.sub': 'Remplacement',
  'live.title': 'En direct',
  'today.title': "Matchs d'aujourd'hui",
  'today.on': 'Matchs',
  'today.onDate': 'Matchs du {date}',
  'next.label': 'Prochain match de {team}',
  'next.in': 'dans {countdown}',
  'countdown.now': 'maintenant',
  'ambient.syncing': 'en direct · synchronisation…',
  'moment.goal': 'BUT !',
  'moment.ownGoal': 'But contre son camp',
  'moment.ownGoalDetail': 'contre son camp',
  'moment.goalFor': 'But pour {team}',
  'moment.goals': 'Buts',
  'moment.scoreUpdated': 'Score corrigé',
  'moment.penalties': 'Tirs au but',
  'moment.fullTime': 'Fin du match',
  'moment.win': '{team} gagne',
  'moment.draw': 'Match nul',
  heading: '{title} :',
  'today.none': 'Aucun match prévu pour cette date.',
  'live.none': "Aucun match en cours pour l'instant.",
  'live.degraded': 'Scores en direct indisponibles — impossible de joindre le fournisseur de données.',
  'feed.degraded': 'Scores en direct indisponibles — affichage du calendrier.',
  'feed.earlierRecord': 'L’état en direct n’a pas pu être actualisé — affichage de l’enregistrement précédent du fournisseur.',
  'next.none': 'Aucun prochain match trouvé pour {team}.',
  'match.none': 'Aucun match trouvé avec id {id}.',
  'match.kickoff': 'Coup d’envoi',
  'next.unreachable': 'Impossible de joindre le fournisseur de données — aucun prochain match confirmé pour {team}.',
  'match.unreachable': 'Impossible de joindre le fournisseur de données — le match {id} n’a pas pu être consulté.',
  'team.ambiguous': '"{query}" est ambigu. Vouliez-vous dire :',
  'team.ambiguousList': '{question} {teams} ?',
  'stage.group': 'Groupe {group}',
  'stage.groupStage': 'Phase de groupes',
  'stage.r32': 'Seizièmes de finale',
  'stage.r16': 'Huitièmes de finale',
  'stage.qf': 'Quarts de finale',
  'stage.sf': 'Demi-finale',
  'stage.3p': 'Match pour la 3e place',
  'stage.f': 'Finale',
  'stage.friendly': 'Match amical',
  'stage.regular': 'Championnat',
  'stage.league': 'Phase de ligue',
  'stage.po': 'Barrages',
  'round.wild-card': 'Wild card',
  'round.round-one': 'Premier tour',
  'round.conference-semifinals': 'Demi-finale de conférence',
  'round.conference-final': 'Finale de conférence',
  'round.mls-cup': 'MLS Cup',
};

const CATALOGS: Record<Lang, Dict> = { en: EN, es: ES, pt: PT, fr: FR };

/** Normalize MCP/CLI `lang` to a supported catalog (falls back to English). */
export function normalizeLang(lang?: string): Lang {
  const code = (lang ?? 'en').slice(0, 2).toLowerCase();
  if (code === 'es' || code === 'pt' || code === 'fr') return code;
  return 'en';
}

/** Translate a message key with optional `{placeholder}` interpolation. */
export function t(lang: string | undefined, key: string, vars?: Record<string, string>): string {
  // Widen for lookup: callers pass arbitrary string keys (unknown → key echo).
  const dict: Record<string, string> = CATALOGS[normalizeLang(lang)];
  const en: Record<string, string> = EN;
  const s = dict[key] ?? en[key] ?? key;
  if (!vars) return s;
  // ONE pass over the template: a value is inserted as it is and never read
  // again as a template, so a reader's query that looks like a placeholder
  // ("Club {days}") is printed as typed. A placeholder with no value stays.
  return s.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? (vars[name] as string) : whole,
  );
}

/**
 * The ten words of the plugin's moments, as `claudinho ambient --json` sends
 * them (`words`), in this order: core's `moment.*` keys in one language.
 * `goalFor` and `win` are templates holding `{team}` once, which the plugin
 * fills with the record's own names; names, scores and minutes are never
 * translated.
 */
export interface MomentWords {
  readonly goal: string;
  readonly ownGoal: string;
  readonly ownGoalDetail: string;
  readonly goalFor: string;
  readonly goals: string;
  readonly scoreUpdated: string;
  readonly penalties: string;
  readonly fullTime: string;
  readonly win: string;
  readonly draw: string;
}

/** The moment words in `lang` (an unsupported one is English), the templates left unfilled. */
export function momentWords(lang: string | undefined): MomentWords {
  return {
    goal: t(lang, 'moment.goal'),
    ownGoal: t(lang, 'moment.ownGoal'),
    ownGoalDetail: t(lang, 'moment.ownGoalDetail'),
    goalFor: t(lang, 'moment.goalFor'),
    goals: t(lang, 'moment.goals'),
    scoreUpdated: t(lang, 'moment.scoreUpdated'),
    penalties: t(lang, 'moment.penalties'),
    fullTime: t(lang, 'moment.fullTime'),
    win: t(lang, 'moment.win'),
    draw: t(lang, 'moment.draw'),
  };
}

const STAGE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  GROUP: 'stage.groupStage',
  R32: 'stage.r32',
  R16: 'stage.r16',
  QF: 'stage.qf',
  SF: 'stage.sf',
  '3P': 'stage.3p',
  F: 'stage.f',
  FRIENDLY: 'stage.friendly',
  REGULAR: 'stage.regular',
  LEAGUE: 'stage.league',
  PO: 'stage.po',
});

/**
 * Localized stage label, from the match (its stage, its group letter under the
 * group stage, its round's own name, and the words an OTHER stage carries). An
 * `OTHER` stage prints the provider's own words untranslated, or NOTHING when it carries none: a
 * caller that joins a stage into a line drops an empty one with its separator.
 * A bare stage (a bracket round, a `bracket <stage>` filter) is passed as
 * `{ stage }`.
 */
export function stageLabelI18n(
  lang: string | undefined,
  m: Pick<Match, 'stage' | 'group' | 'stageLabel' | 'round'>,
): string {
  // A group letter belongs to the group stage (the seal drops one elsewhere).
  if (m.group && m.stage === 'GROUP') return t(lang, 'stage.group', { group: m.group });
  const round = roundAt(m.stage, m.round);
  if (round) return t(lang, `round.${round}`);
  if (m.stage === 'OTHER') return m.stageLabel ?? '';
  // OWN-property lookup: a stage typed by a reader can be any string.
  const key = Object.hasOwn(STAGE_KEYS, m.stage) ? STAGE_KEYS[m.stage] : undefined;
  return key ? t(lang, key) : m.stage;
}
