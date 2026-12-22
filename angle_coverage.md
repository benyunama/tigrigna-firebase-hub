# Angle Coverage Map (Part 12.1)

Generated from `config/angles_catalog.json` (136 angles) vs `functions/story-angle-engine.js` and `functions/tigrigna-nlg-templates.js` (report only; no engine changes).

## Summary
- **Total catalog angles:** 136
- **Already implemented:** 1
- **Partly implemented:** 33
- **Missing:** 102

## Data Sources: Today vs. Paid APIs
| Source | Status Today | Notes |
|---|---|---|
| `football-data.org` | Active (primary spine) | Fixtures, results, standings, squads (`functions/pl-ucl-data-sources.js`) |
| `ESPN` public JSON | Active | Match summary/events/stats & soccer news |
| `FPL` bootstrap-static | Active | PL player stats, xG/xA, injuries/availability |
| `FotMob` / `ClubElo` | Active (optional/enrichment) | Projections / ratings where available |
| `API-Football` (paid) | Partial (3 endpoints only) | `functions/api-football.js` currently calls only `/fixtures`, `/fixtures/headtohead`, `/injuries` (budget 12 calls/sync). Missing: `/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`, `/standings`, `/players/topscorers`, `/players/topassists`, `/sidelined`, `/transfers`, `/coachs`, `/trophies`, `/odds`, `/predictions`. |
| `TheSportsDB` (paid) | Not used yet | No adapter in repo. Needed for TV (`lookuptv`, `eventstv`), highlights, birthdays/honours/milestones, and Ethiopian Premier League (league 4959). |
| Ethiopia / Eritrea API coverage | **Unverified locally** | Requires live `API_FOOTBALL_KEY` query to `/leagues?country=Ethiopia` & national-team fixtures (not guessed). |

## Per-Angle Coverage (136 rows)
| Catalog Code | Group | Prio | Status | Verified Engine Code(s) | Notes |
|---|---|---|---|---|---|
| `PRE_TITLE_DECIDER` | pre_match | 5 | partly implemented | TITLE_SIX_POINTER | Engine has TITLE_SIX_POINTER; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_DERBY` | pre_match | 5 | partly implemented | DERBY_RIVALRY | Engine has DERBY_RIVALRY; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_KNOCKOUT_STAKES` | pre_match | 5 | missing | — | No detector in story-angle-engine.js (needs detect_pre_knockout_stakes) |
| `PRE_RELEGATION_SIXPOINTER` | pre_match | 4 | partly implemented | RELEGATION_SIX_POINTER | Engine has RELEGATION_SIX_POINTER; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_TOP_VS_BOTTOM` | pre_match | 3 | partly implemented | ROUTINE_FIXTURE | Engine has ROUTINE_FIXTURE; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_STREAK_ON_LINE` | pre_match | 4 | partly implemented | EXTREME_STREAK_ALERT | Engine has EXTREME_STREAK_ALERT; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_FORM_CONTRAST` | pre_match | 3 | partly implemented | CONTRASTING_FORM_COLLISION | Engine has CONTRASTING_FORM_COLLISION; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_H2H_DOMINANCE` | pre_match | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pre_h2h_dominance) |
| `PRE_H2H_DROUGHT` | pre_match | 4 | partly implemented | H2H_CURSE_WATCH, REMATCH_REVENGE_ANGLE | Engine has H2H_CURSE_WATCH, REMATCH_REVENGE_ANGLE; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_FIRST_MEETING` | pre_match | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pre_first_meeting) |
| `PRE_MILESTONE_WATCH` | pre_match | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pre_milestone_watch) |
| `PRE_KEY_ABSENCE` | pre_match | 4 | partly implemented | KEY_ABSENCE_SHOCK | Engine has KEY_ABSENCE_SHOCK; differs on history/API-Football/TheSportsDB data or thresholds |
| `PRE_PLAYER_RETURN` | pre_match | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pre_player_return) |
| `PRE_MANAGER_DEBUT` | pre_match | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pre_manager_debut) |
| `PRE_MANAGER_REUNION` | pre_match | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pre_manager_reunion) |
| `PRE_SUSPENSION_RISK` | pre_match | 2 | missing | — | No detector in story-angle-engine.js (needs detect_pre_suspension_risk) |
| `PRE_LINEUP_SURPRISE` | pre_match | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pre_lineup_surprise) |
| `PRE_PREDICTION` | pre_match | 1 | missing | — | No detector in story-angle-engine.js (needs detect_pre_prediction) |
| `PRE_KICKOFF_INFO` | pre_match | 1 | missing | — | No detector in story-angle-engine.js (needs detect_pre_kickoff_info) |
| `LIVE_GOAL` | live | 3 | missing | — | No detector in story-angle-engine.js (needs detect_live_goal) |
| `LIVE_EARLY_GOAL` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_early_goal) |
| `LIVE_EQUALISER` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_equaliser) |
| `LIVE_LEAD_CHANGE` | live | 5 | missing | — | No detector in story-angle-engine.js (needs detect_live_lead_change) |
| `LIVE_PENALTY` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_penalty) |
| `LIVE_RED_CARD` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_red_card) |
| `LIVE_VAR` | live | 3 | missing | — | No detector in story-angle-engine.js (needs detect_live_var) |
| `LIVE_HATTRICK` | live | 5 | missing | — | No detector in story-angle-engine.js (needs detect_live_hattrick) |
| `LIVE_HALFTIME_SURPRISE` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_halftime_surprise) |
| `LIVE_AS_IT_STANDS` | live | 4 | missing | — | No detector in story-angle-engine.js (needs detect_live_as_it_stands) |
| `LIVE_SHOOTOUT` | live | 5 | missing | — | No detector in story-angle-engine.js (needs detect_live_shootout) |
| `FT_LATE_WINNER` | full_time | 5 | partly implemented | LATE_DRAMA, LATE_DAGGER_WINNER | Engine has LATE_DRAMA, LATE_DAGGER_WINNER; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_LATE_EQUALISER` | full_time | 5 | partly implemented | LATE_RESCUE_DRAW | Engine has LATE_RESCUE_DRAW; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_COMEBACK` | full_time | 5 | partly implemented | COMEBACK, COMEBACK_TURNAROUND | Engine has COMEBACK, COMEBACK_TURNAROUND; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_COMEBACK_BIG` | full_time | 5 | missing | — | No detector in story-angle-engine.js (needs detect_ft_comeback_big) |
| `FT_LEAD_THROWN` | full_time | 4 | missing | — | No detector in story-angle-engine.js (needs detect_ft_lead_thrown) |
| `FT_UPSET` | full_time | 5 | partly implemented | SHOCK_UPSET | Engine has SHOCK_UPSET; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_THRASHING` | full_time | 4 | partly implemented | GOAL_FEST_DEMOLITION | Engine has GOAL_FEST_DEMOLITION; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_GOAL_FEST` | full_time | 4 | partly implemented | GOAL_FEST | Engine has GOAL_FEST; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_GOALLESS` | full_time | 2 | missing | — | No detector in story-angle-engine.js (needs detect_ft_goalless) |
| `FT_SMASH_AND_GRAB` | full_time | 3 | partly implemented | SMASH_AND_GRAB | Engine has SMASH_AND_GRAB; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_DOMINANT_NO_WIN` | full_time | 3 | partly implemented | SHARP_VS_WASTEFUL | Engine has SHARP_VS_WASTEFUL; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_TEN_MEN` | full_time | 4 | partly implemented | TEN_MAN_RESULT, TEN_MAN_HEROICS | Engine has TEN_MAN_RESULT, TEN_MAN_HEROICS; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_PENALTY_DECIDED` | full_time | 3 | partly implemented | COSTLY_PENALTY_MISS, MISSED_PEN, PENALTY | Engine has COSTLY_PENALTY_MISS, MISSED_PEN, PENALTY; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_OWN_GOAL_DECIDED` | full_time | 3 | missing | — | No detector in story-angle-engine.js (needs detect_ft_own_goal_decided) |
| `FT_EXTRA_TIME` | full_time | 4 | missing | — | No detector in story-angle-engine.js (needs detect_ft_extra_time) |
| `FT_SHOOTOUT` | full_time | 5 | missing | — | No detector in story-angle-engine.js (needs detect_ft_shootout) |
| `FT_AGGREGATE_TURNAROUND` | full_time | 5 | missing | — | No detector in story-angle-engine.js (needs detect_ft_aggregate_turnaround) |
| `FT_KEEPER_SHUTOUT` | full_time | 3 | partly implemented | WALL_IN_GOAL | Engine has WALL_IN_GOAL; differs on history/API-Football/TheSportsDB data or thresholds |
| `FT_RECORD_SCORELINE` | full_time | 4 | missing | — | No detector in story-angle-engine.js (needs detect_ft_record_scoreline) |
| `FT_POSTPONED` | full_time | 4 | missing | — | No detector in story-angle-engine.js (needs detect_ft_postponed) |
| `FT_STANDARD` | full_time | 1 | partly implemented | ROUTINE_RESULT, MARQUEE_RESULT | Engine has ROUTINE_RESULT, MARQUEE_RESULT; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_HATTRICK` | player | 5 | partly implemented | HAT_TRICK_HERO | Engine has HAT_TRICK_HERO; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_BRACE` | player | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pl_brace) |
| `PL_GOAL_AND_ASSIST` | player | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pl_goal_and_assist) |
| `PL_ASSIST_HAUL` | player | 3 | partly implemented | PLAYMAKER_HUB | Engine has PLAYMAKER_HUB; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_FIRST_GOAL_CLUB` | player | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pl_first_goal_club) |
| `PL_DEBUT` | player | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pl_debut) |
| `PL_DEBUT_GOAL` | player | 5 | missing | — | No detector in story-angle-engine.js (needs detect_pl_debut_goal) |
| `PL_MILESTONE` | player | 5 | missing | — | No detector in story-angle-engine.js (needs detect_pl_milestone) |
| `PL_SCORING_STREAK` | player | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pl_scoring_streak) |
| `PL_DROUGHT_ENDED` | player | 4 | partly implemented | DROUGHT_BROKEN | Engine has DROUGHT_BROKEN; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_SUB_IMPACT` | player | 4 | partly implemented | SUPER_SUB_IMPACT, SUB_GOAL | Engine has SUPER_SUB_IMPACT, SUB_GOAL; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_KEEPER_HERO` | player | 4 | already implemented | WALL_IN_GOAL | Engine has WALL_IN_GOAL in story-angle-engine.js / tigrigna-nlg-templates.js |
| `PL_TEENAGER` | player | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pl_teenager) |
| `PL_VETERAN` | player | 3 | missing | — | No detector in story-angle-engine.js (needs detect_pl_veteran) |
| `PL_TOP_RATED` | player | 2 | missing | — | No detector in story-angle-engine.js (needs detect_pl_top_rated) |
| `PL_AGAINST_FORMER_CLUB` | player | 4 | missing | — | No detector in story-angle-engine.js (needs detect_pl_against_former_club) |
| `PL_RED_CARD_COST` | player | 3 | partly implemented | RED_CARD_COLLAPSE | Engine has RED_CARD_COLLAPSE; differs on history/API-Football/TheSportsDB data or thresholds |
| `PL_TOP_SCORER_RACE` | player | 4 | partly implemented | GOLDEN_BOOT_RACE | Engine has GOLDEN_BOOT_RACE; differs on history/API-Football/TheSportsDB data or thresholds |
| `TM_WIN_STREAK` | team_form | 4 | partly implemented | WIN_STREAK, STREAK_MILESTONE, HOT_FORM_WAVE | Engine has WIN_STREAK, STREAK_MILESTONE, HOT_FORM_WAVE; differs on history/API-Football/TheSportsDB data or thresholds |
| `TM_UNBEATEN_RUN` | team_form | 4 | partly implemented | STREAK_MILESTONE | Engine has STREAK_MILESTONE; differs on history/API-Football/TheSportsDB data or thresholds |
| `TM_WINLESS_RUN` | team_form | 4 | missing | — | No detector in story-angle-engine.js (needs detect_tm_winless_run) |
| `TM_RUN_ENDED` | team_form | 5 | missing | — | No detector in story-angle-engine.js (needs detect_tm_run_ended) |
| `TM_CLEAN_SHEET_RUN` | team_form | 3 | missing | — | No detector in story-angle-engine.js (needs detect_tm_clean_sheet_run) |
| `TM_GOAL_DROUGHT` | team_form | 3 | missing | — | No detector in story-angle-engine.js (needs detect_tm_goal_drought) |
| `TM_SCORING_RUN` | team_form | 3 | missing | — | No detector in story-angle-engine.js (needs detect_tm_scoring_run) |
| `TM_HOME_FORTRESS` | team_form | 3 | partly implemented | HOME_UNBEATEN | Engine has HOME_UNBEATEN; differs on history/API-Football/TheSportsDB data or thresholds |
| `TM_AWAY_WOES` | team_form | 3 | missing | — | No detector in story-angle-engine.js (needs detect_tm_away_woes) |
| `TM_FIRST_WIN` | team_form | 5 | missing | — | No detector in story-angle-engine.js (needs detect_tm_first_win) |
| `TM_FIRST_LOSS` | team_form | 5 | missing | — | No detector in story-angle-engine.js (needs detect_tm_first_loss) |
| `TM_POINTS_PACE` | team_form | 2 | missing | — | No detector in story-angle-engine.js (needs detect_tm_points_pace) |
| `TB_NEW_LEADER` | table_competition | 5 | partly implemented | NEW_LEADER | Engine has NEW_LEADER; differs on history/API-Football/TheSportsDB data or thresholds |
| `TB_GAP_CHANGE` | table_competition | 3 | partly implemented | TITLE_GAP_THRESHOLD, TITLE_RACE_SWING | Engine has TITLE_GAP_THRESHOLD, TITLE_RACE_SWING; differs on history/API-Football/TheSportsDB data or thresholds |
| `TB_TITLE_CLINCHED` | table_competition | 5 | missing | — | No detector in story-angle-engine.js (needs detect_tb_title_clinched) |
| `TB_RELEGATED` | table_competition | 5 | missing | — | No detector in story-angle-engine.js (needs detect_tb_relegated) |
| `TB_SAFE` | table_competition | 4 | missing | — | No detector in story-angle-engine.js (needs detect_tb_safe) |
| `TB_INTO_QUALIFICATION` | table_competition | 4 | partly implemented | ZONE_BOUNDARY_SWAP | Engine has ZONE_BOUNDARY_SWAP; differs on history/API-Football/TheSportsDB data or thresholds |
| `TB_INTO_DROP_ZONE` | table_competition | 4 | partly implemented | ZONE_BOUNDARY_SWAP, RELEGATION_CHANGE | Engine has ZONE_BOUNDARY_SWAP, RELEGATION_CHANGE; differs on history/API-Football/TheSportsDB data or thresholds |
| `TB_OUT_OF_DROP_ZONE` | table_competition | 3 | missing | — | No detector in story-angle-engine.js (needs detect_tb_out_of_drop_zone) |
| `TB_BIGGEST_MOVER` | table_competition | 2 | missing | — | No detector in story-angle-engine.js (needs detect_tb_biggest_mover) |
| `RD_ROUNDUP` | table_competition | 3 | missing | — | No detector in story-angle-engine.js (needs detect_rd_roundup) |
| `RD_ROUND_STATS` | table_competition | 2 | missing | — | No detector in story-angle-engine.js (needs detect_rd_round_stats) |
| `CP_QUALIFIED` | table_competition | 4 | missing | — | No detector in story-angle-engine.js (needs detect_cp_qualified) |
| `CP_ELIMINATED` | table_competition | 5 | missing | — | No detector in story-angle-engine.js (needs detect_cp_eliminated) |
| `CP_DRAW_MADE` | table_competition | 3 | missing | — | No detector in story-angle-engine.js (needs detect_cp_draw_made) |
| `CP_FINAL` | table_competition | 5 | missing | — | No detector in story-angle-engine.js (needs detect_cp_final) |
| `SS_SEASON_START` | table_competition | 3 | missing | — | No detector in story-angle-engine.js (needs detect_ss_season_start) |
| `SS_SEASON_REVIEW` | table_competition | 4 | missing | — | No detector in story-angle-engine.js (needs detect_ss_season_review) |
| `SS_TEAM_OF_WEEK` | table_competition | 2 | missing | — | No detector in story-angle-engine.js (needs detect_ss_team_of_week) |
| `HR_PLAYER_SCORED` | horn | 5 | missing | — | No detector in story-angle-engine.js (needs detect_hr_player_scored) |
| `HR_PLAYER_APPEARED` | horn | 3 | missing | — | No detector in story-angle-engine.js (needs detect_hr_player_appeared) |
| `HR_PLAYER_DEBUT` | horn | 5 | missing | — | No detector in story-angle-engine.js (needs detect_hr_player_debut) |
| `HR_PLAYER_TRANSFER` | horn | 4 | missing | — | No detector in story-angle-engine.js (needs detect_hr_player_transfer) |
| `HR_NATIONAL_TEAM` | horn | 5 | missing | — | No detector in story-angle-engine.js (needs detect_hr_national_team) |
| `HR_LOCAL_LEAGUE_RESULT` | horn | 4 | missing | — | No detector in story-angle-engine.js (needs detect_hr_local_league_result) |
| `HR_LOCAL_DERBY` | horn | 5 | missing | — | No detector in story-angle-engine.js (needs detect_hr_local_derby) |
| `HR_CAF_CLUB` | horn | 5 | missing | — | No detector in story-angle-engine.js (needs detect_hr_caf_club) |
| `HR_AFRICAN_STAR` | horn | 3 | missing | — | No detector in story-angle-engine.js (needs detect_hr_african_star) |
| `HR_FAN_CLUB` | horn | null | missing | — | No detector in story-angle-engine.js (needs detect_hr_fan_club) |
| `HR_DIASPORA_KICKOFF` | horn | 1 | missing | — | No detector in story-angle-engine.js (needs detect_hr_diaspora_kickoff) |
| `OF_TRANSFER_DONE` | off_pitch | 4 | missing | — | No detector in story-angle-engine.js (needs detect_of_transfer_done) |
| `OF_INJURY_NEWS` | off_pitch | 3 | missing | — | No detector in story-angle-engine.js (needs detect_of_injury_news) |
| `OF_SUSPENSION` | off_pitch | 3 | missing | — | No detector in story-angle-engine.js (needs detect_of_suspension) |
| `OF_MANAGER_LEFT` | off_pitch | 5 | missing | — | No detector in story-angle-engine.js (needs detect_of_manager_left) |
| `OF_MANAGER_APPOINTED` | off_pitch | 5 | missing | — | No detector in story-angle-engine.js (needs detect_of_manager_appointed) |
| `OF_TROPHY_TALLY` | off_pitch | 3 | missing | — | No detector in story-angle-engine.js (needs detect_of_trophy_tally) |
| `OF_BIRTHDAY` | off_pitch | 1 | missing | — | No detector in story-angle-engine.js (needs detect_of_birthday) |
| `OF_ON_THIS_DAY` | off_pitch | 2 | missing | — | No detector in story-angle-engine.js (needs detect_of_on_this_day) |
| `OF_CONTRACT_END` | off_pitch | 2 | missing | — | No detector in story-angle-engine.js (needs detect_of_contract_end) |
| `OF_WEEK_AHEAD` | off_pitch | 3 | missing | — | No detector in story-angle-engine.js (needs detect_of_week_ahead) |
| `OF_HIGHLIGHTS` | off_pitch | 2 | missing | — | No detector in story-angle-engine.js (needs detect_of_highlights) |
| `BT_FAVOURITE` | odds | 2 | missing | — | No detector in story-angle-engine.js (needs detect_bt_favourite) |
| `BT_CLOSE_CALL` | odds | 2 | missing | — | No detector in story-angle-engine.js (needs detect_bt_close_call) |
| `BT_UPSET_BY_ODDS` | odds | 5 | missing | — | No detector in story-angle-engine.js (needs detect_bt_upset_by_odds) |
| `BT_ODDS_SHIFT` | odds | 2 | missing | — | No detector in story-angle-engine.js (needs detect_bt_odds_shift) |
| `BT_FAVOURITES_REPORT` | odds | 3 | missing | — | No detector in story-angle-engine.js (needs detect_bt_favourites_report) |
| `BT_GOALS_TREND` | odds | 2 | missing | — | No detector in story-angle-engine.js (needs detect_bt_goals_trend) |
| `BT_PREDICTION_CHECK` | odds | 2 | missing | — | No detector in story-angle-engine.js (needs detect_bt_prediction_check) |
| `AU_POLL_PREDICT` | audience | 3 | missing | — | No detector in story-angle-engine.js (needs detect_au_poll_predict) |
| `AU_POLL_RESULT` | audience | 4 | missing | — | No detector in story-angle-engine.js (needs detect_au_poll_result) |
| `AU_CROWD_WRONG` | audience | 4 | missing | — | No detector in story-angle-engine.js (needs detect_au_crowd_wrong) |
| `AU_LEADERBOARD` | audience | 3 | missing | — | No detector in story-angle-engine.js (needs detect_au_leaderboard) |
| `AU_PLAYER_VOTE` | audience | 3 | missing | — | No detector in story-angle-engine.js (needs detect_au_player_vote) |
| `AU_QUIZ` | audience | 2 | missing | — | No detector in story-angle-engine.js (needs detect_au_quiz) |
| `AU_REACTION_PROMPT` | audience | 1 | missing | — | No detector in story-angle-engine.js (needs detect_au_reaction_prompt) |
| `AU_CHANNEL_MILESTONE` | audience | 4 | missing | — | No detector in story-angle-engine.js (needs detect_au_channel_milestone) |
