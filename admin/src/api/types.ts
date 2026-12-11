export type TournamentType = 'cup' | 'internal'
export type TournamentCategory = 'fun' | 'daily' | 'formal'
export type TournamentStage = 'draft' | 'registration' | 'running' | 'finished'
export type Visibility = 'hidden' | 'visible'
export type PublishStatus = 'draft' | 'published' | 'withdrawn'

export interface RuleSection {
  title: string
  content: string
  sortOrder: number
}

export interface Tournament {
  id: string
  name: string
  type: TournamentType
  category: TournamentCategory
  edition: number | null
  seasonLabel: string
  description: string
  matchDays: string
  stage: TournamentStage
  visibility: Visibility
  registrationEnabled: boolean
  registrationStartAt: string | null
  registrationEndAt: string | null
  slots: Record<'top' | 'jungle' | 'mid' | 'bot' | 'support', number>
  allowSecondaryPosition: boolean
  autoStageEnabled: boolean
  autoAdvanceTeams: boolean
  groupCount: number
  internalGroupSize: number
  rulesDraftSections: RuleSection[]
  publishedRulesSections: RuleSection[]
  rulesPublishedAt: string | null
  scoringConfig: Record<string, unknown>
  finishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface TournamentDeletionSummary {
  tournament: { id: string; name: string }
  counts: {
    announcements: number
    registrations: number
    registrationCounters: number
    teams: number
    teamMembers: number
    teamInvitations: number
    groups: number
    honors: number
    matches: number
    games: number
    gameParticipants: number
    replayJobs: number
    auctionSessions: number
    auctionTeams: number
    auctionPlayers: number
    auctionLots: number
    auctionBids: number
    auctionPointLedger: number
    auctionValueLedger: number
    auctionRoster: number
    auctionEvents: number
    auctionLivePublic: number
  }
  storageFileCount: number
  activeAuctionSessions: number
  deletable: boolean
  blockingReason: string
  totalDocuments: number
}

export interface TournamentInput {
  name: string
  type: TournamentType
  category: TournamentCategory
  edition: number | null
  seasonLabel: string
  description: string
  matchDays: string
  stage: TournamentStage
  registrationEnabled: boolean
  registrationStartAt: string | null
  registrationEndAt: string | null
  slots: Tournament['slots']
  autoStageEnabled: boolean
  autoAdvanceTeams: boolean
}

export interface StageAutomationStatus {
  stage: TournamentStage
  config: { enabled: boolean; teams: boolean }
  registration: { used: number; total: number; ready: boolean }
  teams: {
    expected: number
    locked: number
    complete: number
    pendingInvitations: number
    hasSchedule: boolean
    ready: boolean
  }
}

export interface AuctionConfig {
  initialPoints: number
  pointsMode: 'formula' | 'manual'
  matchWinPoints: number
  rosterSize: number
  openDurationSec: number
  extensionSec: number
  minIncrement: number
  darkStartPrice: number
  darkDurationSec: number
  reverseDurationSec: number
}

export interface AuctionSession {
  id: string
  tournamentId: string
  name: string
  status: 'draft' | 'ready' | 'open_auction' | 'dark_auction' | 'completed' | 'cancelled'
  config: AuctionConfig
  currentLotId: string | null
  createdByUid: string
  createdAt: string | null
  updatedAt: string | null
}

export interface AuctionProfile {
  nickname: string
  displayGameId: string
  primaryPosition: string | null
  secondaryPosition: string | null
  currentRankLabel: string
}

export interface AuctionTeam {
  id: string
  sessionId: string
  teamId: string
  captainPlayerId: string
  teamName: string
  totalPoints: number
  frozenPoints: number
  availablePoints: number
  rosterSize: number
  acquiredCount: number
  baseInitialPoints: number | null
  initialPointsSource: string
  captainScoreSnapshot: number | null
  manualPointsLocked: boolean
  version: number
}

export interface AuctionLot {
  id: string
  sessionId: string
  playerId: string
  profile: AuctionProfile
  round: 1 | 2
  status: 'waiting' | 'open_bidding' | 'sold' | 'open_unsold' | 'dark_auction' | 'pending_reverse' | 'unsold'
  startPrice: number
  currentBidId?: string | null
  currentTeamId?: string | null
  currentTeamName?: string
  currentAmount?: number
  soldAmount?: number
  reverseCandidateTeamIds?: string[]
  reverseAmount?: number
  unsoldReason?: string
  endAt: string | null
  reverseEndAt?: string | null
  pausedAt: string | null
  pausedRemainingMs: number
  startedAt?: string | null
  settledAt: string | null
  version: number
}

export interface AuctionBid {
  id: string
  sessionId: string
  lotId: string
  teamId: string
  teamName: string
  amount: number
  status: 'leading' | 'outbid' | 'won' | 'replaced' | 'reverse_candidate'
  createdAt: string | null
  updatedAt: string | null
}

export interface AuctionPlayer {
  id: string
  sessionId: string
  playerId: string
  profile: AuctionProfile
  valueSnapshot: number
  orderLocked: boolean
  importedAt: string | null
  updatedAt: string | null
}

export interface AuctionControlData {
  session: AuctionSession & { pausedAt: string | null; startedAt: string | null }
  currentLot: AuctionLot | null
  counts: Record<string, number>
  progress: { current: number; total: number }
  teams: AuctionTeam[]
  results?: AuctionLot[]
  lots?: AuctionLot[]
}

export interface Announcement {
  id: string
  tournamentId: string
  content: string
  publishStatus: PublishStatus
  publishedAt: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface HonorRosterMember {
  playerId: string | null
  position: string | null
  nickname: string
  gameId: string
}

export interface HonorItem {
  id: string
  tournamentId: string
  cupName: string
  seasonLabel: string
  edition: number | null
  championTeamId: string | null
  championTeamName: string
  runnerUpTeamName: string
  finalScore: string
  roster: HonorRosterMember[]
  createdAt: string | null
  updatedAt: string | null
}

export interface AdminProfile {
  displayName: string
  username: string
  role: 'admin'
}

export interface DashboardData {
  tournamentCount: number
  visibleTournamentCount: number
  pinnedTournamentId: string | null
  pendingReplayMatches?: number
  failedReplayJobs?: number
}

export interface ListResult<T> {
  items: T[]
  nextOffset: number | null
}

export interface RegistrationProfile {
  nickname: string
  displayGameId: string
  primaryPosition: string | null
  secondaryPosition: string | null
  currentRankLabel: string
}

export interface RegistrationItem {
  id: string
  tournamentId: string
  playerId: string
  position: 'top' | 'jungle' | 'mid' | 'bot' | 'support'
  willingSubstitute: boolean
  status: 'active' | 'withdrawn'
  receiptNo: string
  profile: RegistrationProfile
  auctionValue: number
  withdrawReason: string
  withdrawnBy: string | null
  submittedAt: string
  withdrawnAt: string | null
  updatedAt: string
}

export type TeamStatus = 'forming' | 'locked' | 'disbanded'

export interface TeamSummary {
  id: string
  tournamentId: string
  name: string
  status: TeamStatus
  source: 'player' | 'admin'
  captainPlayerId: string
  captainProfile: RegistrationProfile | null
  memberCount: number
  maxMembers: number
  groupId: string | null
  groupName: string
  version: number
  updatedAt: string
}

export interface TeamMember {
  playerId: string
  position: 'top' | 'jungle' | 'mid' | 'bot' | 'support'
  status: 'active' | 'removed'
  joinedAt: string | null
  removedAt: string | null
  profile: RegistrationProfile
}

export interface TeamDetail {
  team: TeamSummary
  members: TeamMember[]
}

export interface GroupItem {
  id: string
  tournamentId: string
  name: string
  createdAt: string
  updatedAt: string
}

export type MatchStatus = 'scheduled' | 'completed' | 'void'
export type StageFormat = 'round_robin' | 'single_elimination' | 'manual'

export interface PlanGroup {
  index: number
  groupId: string
  name: string
}

export interface TournamentStageInfo {
  id: string
  tournamentId: string
  name: string
  format: StageFormat
  advanceFromStageId: string | null
  advanceTopN: number | null
  advancePairing: 'cross' | 'adjacent'
  roundOrder: 'interleave' | 'by_group'
  groupId: string | null
  groupIds: string[]
  groups: PlanGroup[]
  groupCount: number
  teamsPerGroup: number | null
  planBatchId: string | null
  bestOf: 1 | 3 | 5
  matchDurationMin: number
  breakMin: number
  teamIds: string[]
  status: 'draft' | 'active' | 'completed'
  planning: boolean
  expectedTeamCount: number | null
  planPublishStatus: 'draft' | 'published' | 'withdrawn'
  planPublishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface SchedulePreviewMatch {
  key: string
  roundNo: number
  matchIndex: number
  homeTeamId: string | null
  awayTeamId: string | null
  homeTeamName: string
  awayTeamName: string
  scheduledAt: string
  bestOf: 1 | 3 | 5
  isBye: boolean
}

export interface StageSchedulePreview {
  stage: {
    name: string
    format: Exclude<StageFormat, 'manual'>
    advanceFromStageId: string | null
    advanceTopN: number | null
    groupId: string | null
    bestOf: 1 | 3 | 5
    planning?: boolean
    expectedTeamCount?: number | null
    matchDurationMin: number
    breakMin: number
    venue: string
  }
  rounds: Array<{ roundNo: number; matches: SchedulePreviewMatch[] }>
}
export interface StageStandingItem {
  rank: number
  teamId: string
  teamName: string
  played: number
  wins: number
  losses: number
  points: number
  gameWins: number
  gameLosses: number
  gameDiff: number
}

export interface StageStandings {
  stage: { id: string; name: string; winPoints: number }
  groupId: string | null
  groups: PlanGroup[]
  items: StageStandingItem[]
  tiebreakers: string[]
}

export interface PlanPreviewMatch {
  key: string
  groupId: string | null
  groupName: string
  isBye: boolean
  bestOf: 1 | 3 | 5
  scheduledAt: string
  homeLabel: string
  awayLabel: string
}

export interface PlanPreviewStage {
  index: number
  stageId: string
  name: string
  format: 'round_robin' | 'single_elimination'
  bestOf: 1 | 3 | 5
  groupCount: number
  teamsPerGroup: number
  advanceTopN: number | null
  advanceFromStageId: string | null
  advancePairing: 'cross' | 'adjacent'
  roundOrder: 'interleave' | 'by_group'
  startAt: string
  endAt: string
  venue: string
  warnings: string[]
  groups: PlanGroup[]
  rounds: Array<{ roundNo: number; label?: string; matches: PlanPreviewMatch[] }>
}

export interface TournamentPlanPreview {
  planBatchId: string
  conflicts: string[]
  stages: PlanPreviewStage[]
}
export type MatchPublishStatus = 'draft' | 'published'

export interface MatchItem {
  id: string
  tournamentId: string
  stageId: string | null
  stageName: string
  stageFormat: StageFormat
  groupId: string | null
  groupName: string
  round: string
  roundNo: number | null
  matchIndex: number | null
  homeTeamId: string | null
  homeTeamName: string
  awayTeamId: string | null
  awayTeamName: string
  bestOf: 1 | 3 | 5
  scheduledAt: string
  estimatedDurationMin: number
  venue: string
  isBye: boolean
  generated: boolean
  planning?: boolean
  nextMatchId: string | null
  nextSlot: 'home' | 'away' | null
  scheduleVersion: number
  rescheduleReason: string
  status: MatchStatus
  publishStatus: MatchPublishStatus
  homeScore: number
  awayScore: number
  voidReason: string
  publishedAt: string | null
  voidedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface RegistrationCenter {
  tournament: {
    id: string
    name: string
    stage: TournamentStage
    registrationEnabled: boolean
    registrationStartAt: string | null
    registrationEndAt: string | null
    allowSecondaryPosition: boolean
    registrationOpen: boolean
    slots: Tournament['slots']
  }
  positionCounts: Tournament['slots']
  items: RegistrationItem[]
  nextOffset: number | null
}

export interface RankValue {
  tier: string
  division: 'IV' | 'III' | 'II' | 'I' | null
  lp: number | null
}

export interface AdminPlayerProfile {
  id: string
  nickname: string
  gameId: string
  gameIdKey: string | null
  primaryPosition: string | null
  secondaryPosition: string | null
  currentRank: RankValue | null
  highestRank: RankValue | null
  currentRankLabel: string
  highestRankLabel: string
  auctionValue: number
  createdAt: string | null
  updatedAt: string | null
}

export interface RegistrationCandidate {
  player: AdminPlayerProfile
  registration: RegistrationItem | null
}

export type IdentityClaimStatus = 'pending' | 'approved' | 'rejected'

export interface IdentityClaim {
  id: string
  displayGameId: string
  gameIdKey: string
  managedPlayer: AdminPlayerProfile | null
  claimantPlayer: AdminPlayerProfile | null
  counts: {
    registrations: number
    gameParticipants: number
    teamMembers: number
    auctionPlayers: number
  }
  conflictSummary: {
    existingGameId: string | null
    registrationTournamentIds: string[]
    teamTournamentIds: string[]
    auctionSessionIds: string[]
  }
  status: IdentityClaimStatus
  requestReason: string
  reviewReason: string
  reviewedAt: string | null
  version: number
  createdAt: string
  updatedAt: string
}

export interface IdentityClaimReviewResult {
  claim: IdentityClaim
  duplicate: boolean
}

export interface RegistrationCandidateRegistration {
  status: 'active' | 'withdrawn'
  position: RegistrationItem['position']
  receiptNo: string
  willingSubstitute: boolean
  submittedAt: string
}

export interface RegistrationCandidateItem {
  player: AdminPlayerProfile
  loggedOut: boolean
  selectable: boolean
  blockedReason: string
  registration: RegistrationCandidateRegistration | null
}

export interface RegistrationCandidateList {
  items: RegistrationCandidateItem[]
  nextOffset: number | null
  truncated: boolean
}

export interface RegistrationCreateResult {
  registration: RegistrationItem
  duplicate: boolean
  restored: boolean
}

export interface RegistrationExport {
  fileName: string
  content: string
  rowCount: number
  createdAt: string
}

export type ReplayStatus = 'uploaded' | 'queued' | 'parsing' | 'needs_review' | 'failed'

export interface ReplayParticipant {
  rawIndex: number
  rawGameName: string | null
  rawGameTag: string | null
  rawGameId: string | null
  gameIdKey: string | null
  side: '100' | '200' | null
  position: string | null
  champion: string | null
  items: Array<string | null>
  kills: number | null
  deaths: number | null
  assists: number | null
  cs: number | null
  damage: number | null
  gold: number | null
  level: number | null
  visionScore: number | null
  won: boolean | null
  mappingStatus: 'matched' | 'unlinked' | 'unmatched'
  playerId: string | null
  mappingNote: string
}

export interface ReplayJob {
  id: string
  tournamentId: string
  matchId: string
  gameNumber: number
  fileName: string
  declaredSize: number
  size: number
  status: ReplayStatus
  parserVersion: string
  homeSide: '100' | '200'
  attempts: number
  errorCode: string
  errorMessage: string
  rawResultAvailable: boolean
  duplicateOfJobId: string | null
  createdAt: string | null
  updatedAt: string | null
  preview?: {
    gameVersion: string
    durationMs: number
    winningSide: '100' | '200'
    participants: ReplayParticipant[]
    teamStats: Array<Record<string, number | string | null>>
    warnings: string[]
  }
}

export interface ReplayMember {
  playerId: string
  position: string
  teamId: string
  teamName: string
  profile: {
    nickname: string
    gameId: string
    gameIdKey: string | null
  }
}

export interface ReplayJobDetail {
  job: ReplayJob
  members: ReplayMember[]
}

export interface ReplayUploadResult {
  job: ReplayJob
  cloudPath: string
  fileId?: string
  uploadRequired: boolean
  duplicate?: boolean
  duplicateOfJobId?: string
}

export interface GameItem {
  id: string
  tournamentId: string
  matchId: string
  gameNumber: number
  sourceType: 'replay' | 'forfeit'
  publishStatus: 'draft' | 'published' | 'retracted'
  winnerTeamId: string
  durationMs: number | null
  teamStats: Record<string, unknown> | null
  replayJobId: string | null
  forfeitTeamId: string | null
  forfeitReason: string
  version: number
  publishedAt: string | null
  retractedAt: string | null
  retractReason: string
  createdAt: string | null
  updatedAt: string | null
}
