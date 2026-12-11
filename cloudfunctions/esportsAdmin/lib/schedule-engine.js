function assertTeams(teamIds) {
  if (!Array.isArray(teamIds) || teamIds.length < 2 || teamIds.length > 64) {
    throw new Error('参赛队伍数量必须为 2 到 64')
  }
  if (new Set(teamIds).size !== teamIds.length) throw new Error('参赛队伍不能重复')
}

function roundRobinRounds(teamIds) {
  assertTeams(teamIds)
  const rotation = [...teamIds]
  if (rotation.length % 2) rotation.push(null)
  const rounds = []
  const count = rotation.length
  for (let roundNo = 1; roundNo <= count - 1; roundNo += 1) {
    const matches = []
    for (let index = 0; index < count / 2; index += 1) {
      const homeTeamId = rotation[index]
      const awayTeamId = rotation[count - 1 - index]
      if (homeTeamId && awayTeamId) matches.push({ key: `r${roundNo}m${matches.length}`, homeTeamId, awayTeamId, matchIndex: matches.length })
    }
    rounds.push({ roundNo, matches })
    rotation.splice(1, 0, rotation.pop())
  }
  return rounds
}

function seedOrder(size) {
  let order = [1, 2]
  while (order.length < size) {
    const nextSize = order.length * 2 + 1
    order = order.flatMap((seed) => [seed, nextSize - seed])
  }
  return order
}

function singleEliminationRounds(teamIds) {
  assertTeams(teamIds)
  const size = 2 ** Math.ceil(Math.log2(teamIds.length))
  const seeds = seedOrder(size)
  const rounds = []
  const firstMatches = []
  for (let index = 0; index < size / 2; index += 1) {
    const homeSeed = seeds[index * 2]
    const awaySeed = seeds[index * 2 + 1]
    const homeTeamId = homeSeed <= teamIds.length ? teamIds[homeSeed - 1] : null
    const awayTeamId = awaySeed <= teamIds.length ? teamIds[awaySeed - 1] : null
    const isBye = Boolean(homeTeamId) !== Boolean(awayTeamId)
    firstMatches.push({
      key: `r1m${index}`, roundNo: 1, matchIndex: index,
      homeTeamId, awayTeamId, homeSeed, awaySeed,
      homeSource: { type: 'seed', seed: homeSeed },
      awaySource: { type: 'seed', seed: awaySeed },
      isBye, winnerTeamId: isBye ? homeTeamId || awayTeamId : null,
      nextKey: `r2m${Math.floor(index / 2)}`, nextSlot: index % 2 === 0 ? 'home' : 'away'
    })
  }
  rounds.push({ roundNo: 1, matches: firstMatches })
  const roundCount = Math.log2(size)
  for (let roundNo = 2; roundNo <= roundCount; roundNo += 1) {
    const matches = []
    const matchCount = size / (2 ** roundNo)
    for (let index = 0; index < matchCount; index += 1) {
      matches.push({
        key: `r${roundNo}m${index}`, roundNo, matchIndex: index,
        homeTeamId: null, awayTeamId: null,
        homeSource: { type: 'winner', matchKey: `r${roundNo - 1}m${index * 2}` },
        awaySource: { type: 'winner', matchKey: `r${roundNo - 1}m${index * 2 + 1}` },
        isBye: false, winnerTeamId: null,
        nextKey: roundNo < roundCount ? `r${roundNo + 1}m${Math.floor(index / 2)}` : null,
        nextSlot: roundNo < roundCount ? index % 2 === 0 ? 'home' : 'away' : null
      })
    }
    rounds.push({ roundNo, matches })
  }
  const byKey = new Map(rounds.flatMap((round) => round.matches).map((match) => [match.key, match]))
  for (const match of firstMatches) {
    if (!match.isBye) continue
    const next = byKey.get(match.nextKey)
    next[`${match.nextSlot}TeamId`] = match.winnerTeamId
    next[`${match.nextSlot}Source`] = { type: 'team', teamId: match.winnerTeamId }
  }
  return rounds
}

function assignSchedule(rounds, startAt, matchDurationMin, breakMin, bestOf) {
  const stepMs = (matchDurationMin + breakMin) * 60 * 1000
  let cursor = startAt
  return rounds.map((round) => {
    const matches = round.matches.map((match) => {
      const scheduledAt = cursor
      if (!match.isBye) cursor += stepMs
      return {
        ...match,
        roundName: `第 ${round.roundNo} 轮`,
        bestOf,
        scheduledAt,
        estimatedDurationMin: matchDurationMin
      }
    })
    if (round.matches.every((match) => match.isBye)) cursor += stepMs
    return { ...round, matches }
  })
}

function slotSeats(groupIndex, groupId, count) {
  return Array.from({ length: count }, (_, index) => ({
    seatKey: `g${groupIndex}s${index + 1}`,
    groupIndex,
    groupId,
    slot: index + 1,
    rank: index + 1,
    source: { type: 'slot', groupId, slot: index + 1 }
  }))
}

function rankSeats(stageId, groups, topN) {
  const seats = []
  for (const group of groups) {
    for (let rank = 1; rank <= topN; rank += 1) {
      seats.push({
        seatKey: `g${group.index}r${rank}`,
        groupIndex: group.index,
        groupId: group.groupId,
        rank,
        source: { type: 'group_rank', stageId, groupId: group.groupId, rank }
      })
    }
  }
  return seats
}

function sameGroupPair(pair) {
  return Boolean(pair.home && pair.away && pair.home.groupId && pair.home.groupId === pair.away.groupId)
}

function avoidSameGroup(pairs) {
  for (let pass = 0; pass < pairs.length * 2; pass += 1) {
    const index = pairs.findIndex(sameGroupPair)
    if (index < 0) return true
    let fixed = false
    for (let other = 0; other < pairs.length && !fixed; other += 1) {
      if (other === index) continue
      const candidate = pairs[other]
      if (!candidate.home || !candidate.away) continue
      const swapped = { home: pairs[index].home, away: candidate.away }
      const swappedOther = { home: candidate.home, away: pairs[index].away }
      if (sameGroupPair(swapped) || sameGroupPair(swappedOther)) continue
      pairs[index] = swapped
      pairs[other] = swappedOther
      fixed = true
    }
    if (!fixed) return false
  }
  return true
}

/**
 * 把席位两两配成首轮对阵：名次高的对阵名次低的，轮空优先给名次高的席位，
 * 并尽量避免同组相遇。席位总数为奇数或非 2 的幂时自动补轮空。
 */
function pairSeats(seats, options = {}) {
  const ordered = [...seats].sort((left, right) => (left.rank - right.rank) || (left.groupIndex - right.groupIndex))
  const size = 2 ** Math.ceil(Math.log2(Math.max(ordered.length, 2)))
  const byeCount = size - ordered.length
  const pairs = []
  let cursor = 0
  for (let index = 0; index < byeCount; index += 1) {
    pairs.push({ home: ordered[cursor], away: null })
    cursor += 1
  }
  const rest = ordered.slice(cursor)
  for (let index = 0; index < rest.length / 2; index += 1) {
    pairs.push({ home: rest[index], away: rest[rest.length - 1 - index] })
  }
  const avoided = options.avoidSameGroup === false ? true : avoidSameGroup(pairs)
  return { pairs, size, sameGroupAvoided: avoided }
}

function singleEliminationFromPairs(pairs) {
  const roundCount = Math.log2(pairs.length * 2)
  if (!Number.isInteger(roundCount) || roundCount < 1) throw new Error('首轮对阵数量必须是 2 的幂')
  const firstMatches = pairs.map((pair, index) => ({
    key: `r1m${index}`,
    roundNo: 1,
    matchIndex: index,
    homeTeamId: null,
    awayTeamId: null,
    homeSeat: pair.home,
    awaySeat: pair.away,
    homeSource: pair.home.source,
    awaySource: pair.away ? pair.away.source : null,
    isBye: !pair.away,
    winnerTeamId: null,
    nextKey: `r2m${Math.floor(index / 2)}`,
    nextSlot: index % 2 === 0 ? 'home' : 'away'
  }))
  const rounds = [{ roundNo: 1, matches: firstMatches }]
  for (let roundNo = 2; roundNo <= roundCount; roundNo += 1) {
    const matches = []
    const matchCount = pairs.length / (2 ** (roundNo - 1))
    for (let index = 0; index < matchCount; index += 1) {
      matches.push({
        key: `r${roundNo}m${index}`,
        roundNo,
        matchIndex: index,
        homeTeamId: null,
        awayTeamId: null,
        homeSeat: null,
        awaySeat: null,
        homeSource: { type: 'winner', matchKey: `r${roundNo - 1}m${index * 2}` },
        awaySource: { type: 'winner', matchKey: `r${roundNo - 1}m${index * 2 + 1}` },
        isBye: false,
        winnerTeamId: null,
        nextKey: roundNo < roundCount ? `r${roundNo + 1}m${Math.floor(index / 2)}` : null,
        nextSlot: roundNo < roundCount ? (index % 2 === 0 ? 'home' : 'away') : null
      })
    }
    rounds.push({ roundNo, matches })
  }
  // 首轮轮空的席位直接进入下一轮对应位置，来源沿用该席位本身
  const byKey = new Map(rounds.flatMap((round) => round.matches).map((match) => [match.key, match]))
  for (const match of firstMatches) {
    if (!match.isBye) continue
    const next = byKey.get(match.nextKey)
    next[`${match.nextSlot}Seat`] = match.homeSeat
    next[`${match.nextSlot}Source`] = match.homeSource
  }
  return rounds
}

function roundRobinSeatRounds(seats) {
  const byKey = new Map(seats.map((seat) => [seat.seatKey, seat]))
  const rounds = roundRobinRounds(seats.map((seat) => seat.seatKey))
  return rounds.map((round) => ({
    roundNo: round.roundNo,
    matches: round.matches.map((match) => {
      const home = byKey.get(match.homeTeamId)
      const away = byKey.get(match.awayTeamId)
      return {
        key: match.key,
        roundNo: round.roundNo,
        matchIndex: match.matchIndex,
        homeTeamId: null,
        awayTeamId: null,
        homeSeat: home,
        awaySeat: away,
        homeSource: home.source,
        awaySource: away.source,
        isBye: false,
        winnerTeamId: null,
        nextKey: null,
        nextSlot: null
      }
    })
  }))
}

/**
 * 阶段级轮次：第 N 轮包含阶段内每个分组的第 N 轮。
 * groupRounds: [{ groupIndex, groupId, rounds }]
 */
function aggregateStageRounds(groupRounds) {
  const maxRound = Math.max(...groupRounds.map((group) => group.rounds.length))
  const stageRounds = []
  for (let roundNo = 1; roundNo <= maxRound; roundNo += 1) {
    const matches = []
    for (const group of groupRounds) {
      const round = group.rounds.find((item) => item.roundNo === roundNo)
      if (!round) continue
      for (const match of round.matches) {
        matches.push({
          ...match,
          key: `g${group.groupIndex}${match.key}`,
          groupId: group.groupId,
          groupIndex: group.groupIndex
        })
      }
    }
    stageRounds.push({ roundNo, matches })
  }
  return stageRounds
}

module.exports = {
  aggregateStageRounds,
  assignSchedule,
  pairSeats,
  rankSeats,
  roundRobinRounds,
  roundRobinSeatRounds,
  seedOrder,
  singleEliminationFromPairs,
  singleEliminationRounds,
  slotSeats
}
