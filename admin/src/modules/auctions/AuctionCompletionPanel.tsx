import { useCallback, useEffect, useState } from 'react'
import { Alert, App, Button, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import { createActionId } from '../../utils/action'

interface PlacementPreview {
  tournament: { id: string; name: string; stage: string }
  teams: Array<{ id: string; name: string }>
  championTeamId: string | null
  runnerUpTeamId: string | null
  finalMatchId: string | null
  derived: boolean
  ready: boolean
}

interface RosterTeam {
  teamId: string
  teamName: string
  desiredCount: number
  acquiredCount: number
  players: Array<{ playerId: string; profile: { nickname: string }; price: number; status: string }>
  skipped: boolean
  conflicts: Array<{ code: string; message: string }>
}

interface RosterPreview {
  synced: boolean
  syncedAt: string | null
  ready: boolean
  conflictCount: number
  rosterCount: number
  teams: RosterTeam[]
}

export function AuctionCompletionPanel({ sessionId, tournamentId, onChanged }: { sessionId: string; tournamentId: string; onChanged: () => Promise<void> }) {
  const { message, modal } = App.useApp()
  const [placement, setPlacement] = useState<PlacementPreview | null>(null)
  const [roster, setRoster] = useState<RosterPreview | null>(null)
  const [championTeamId, setChampionTeamId] = useState<string>()
  const [runnerUpTeamId, setRunnerUpTeamId] = useState<string>()
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try {
      const [placementResult, rosterResult] = await Promise.all([
        callAdmin<PlacementPreview>('previewAuctionPlacements', { tournamentId }),
        callAdmin<RosterPreview>('getAuctionRosterPreview', { sessionId })
      ])
      setPlacement(placementResult)
      setChampionTeamId((current) => current || placementResult.championTeamId || undefined)
      setRunnerUpTeamId((current) => current || placementResult.runnerUpTeamId || undefined)
      setRoster(rosterResult)
    } catch (error) {
      message.error(error instanceof Error ? error.message : '完成数据加载失败')
    }
  }, [message, sessionId, tournamentId])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  function applyPlacement() {
    if (!championTeamId || !runnerUpTeamId) {
      message.warning('请确认冠军和亚军')
      return
    }
    modal.confirm({
      title: '按赛事最终名次调整选手身价？',
      content: '这里使用赛事最终冠亚军和淘汰结果，不使用拍卖成交排名。冠军队伍选手 +5，亚军 +3，其余参赛队伍选手 -4。同一赛事同一选手只会记录一次最终名次。',
      onOk: async () => {
        setBusy('placement')
        try {
          const result = await callAdmin<{ items: unknown[] }>('applyAuctionPlacements', { tournamentId, championTeamId, runnerUpTeamId })
          message.success(`已处理 ${result.items.length} 名选手的身价事件`)
          await onChanged()
          await load()
        } catch (error) {
          message.error(error instanceof Error ? error.message : '名次结算失败')
        } finally {
          setBusy('')
        }
      }
    })
  }

  function sync() {
    modal.confirm({
      title: '同步拍卖结果到正式战队？',
      content: '保留各队队长，替换有拍得选手战队的其他正式成员。空战队不变；此操作不会再次扣款。',
      onOk: async () => {
        setBusy('sync')
        try {
          await callAdmin('syncAuctionRoster', { sessionId, clientActionId: createActionId('auction-roster-sync') })
          message.success('正式阵容已同步')
          await onChanged()
          await load()
        } catch (error) {
          message.error(error instanceof Error ? error.message : '阵容同步失败')
          await load()
        } finally {
          setBusy('')
        }
      }
    })
  }

  async function exportCsv() {
    setBusy('export')
    try {
      const result = await callAdmin<{ fileName: string; content: string }>('exportAuctionSettlement', { sessionId })
      const url = URL.createObjectURL(new Blob([result.content], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = result.fileName
      link.click()
      URL.revokeObjectURL(url)
      message.success('结算表已导出')
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败')
    } finally {
      setBusy('')
    }
  }

  const columns: ColumnsType<RosterTeam> = [
    { title: '战队', dataIndex: 'teamName', width: 150 },
    { title: '拍得选手', width: 320, render: (_, row) => row.players.length ? <Space wrap>{row.players.map((player) => <Tag key={player.playerId}>{player.profile.nickname} · {player.price}w</Tag>)}</Space> : <span className="muted">无，保持原阵容</span> },
    { title: '预计正式人数', dataIndex: 'desiredCount', width: 130, render: (value, row) => row.skipped ? '不变' : `${value} / 5` },
    { title: '检查结果', width: 320, render: (_, row) => row.conflicts.length ? <Space wrap>{row.conflicts.map((item) => <Tag color="red" key={`${item.code}-${item.message}`}>{item.message}</Tag>)}</Space> : <Tag color="teal">{row.skipped ? '无需同步' : '可同步'}</Tag> }
  ]

  return (
    <div className="auction-completion-grid">
      <section className="panel">
        <div className="auction-section-heading"><div><h2>赛事最终名次与身价（非拍卖名次）</h2><p>冠军、亚军和淘汰均指关联赛事的最终比赛结果，与拍卖成交顺序无关。唯一单败决赛会锁定结果，不能手工覆盖。</p></div></div>
        {placement?.tournament.stage !== 'finished' && <Alert type="warning" showIcon message="赛事尚未结束，确认名次后仍需赛事处于已结束阶段才能结算。" />}
        <Space wrap style={{ marginTop: 16 }}>
          <Select style={{ width: 220 }} placeholder="冠军战队" value={championTeamId} disabled={placement?.derived} options={placement?.teams.map((team) => ({ value: team.id, label: team.name }))} onChange={setChampionTeamId} />
          <Select style={{ width: 220 }} placeholder="亚军战队" value={runnerUpTeamId} disabled={placement?.derived} options={placement?.teams.map((team) => ({ value: team.id, label: team.name }))} onChange={setRunnerUpTeamId} />
          <Button type="primary" loading={busy === 'placement'} disabled={!championTeamId || !runnerUpTeamId || championTeamId === runnerUpTeamId || placement?.tournament.stage !== 'finished'} onClick={applyPlacement}>按赛事名次结算身价</Button>
        </Space>
        {placement?.derived && <div className="auction-import-summary">已按唯一单败决赛锁定实际冠亚军{placement.finalMatchId ? `（决赛 ${placement.finalMatchId}）` : ''}，无需也不能手工覆盖。</div>}
      </section>
      <section className="panel auction-roster-sync-panel">
        <div className="auction-section-heading"><div><h2>正式阵容同步</h2><p>保留队长，只替换有拍得选手的战队；不会重复扣款，也不会静默处理冲突。</p></div><Space><Button loading={busy === 'export'} onClick={exportCsv}>导出结算表</Button><Button type="primary" loading={busy === 'sync'} disabled={!roster?.ready || roster.synced} onClick={sync}>{roster?.synced ? '已同步' : '确认同步'}</Button></Space></div>
        {roster && !roster.ready && !roster.synced && <Alert type="warning" showIcon message={roster.conflictCount ? `存在 ${roster.conflictCount} 项冲突，处理后再同步。` : '暂无可同步阵容或拍卖尚未完成。'} />}
        <Table rowKey="teamId" columns={columns} dataSource={roster?.teams || []} pagination={false} scroll={{ x: 1050 }} />
      </section>
    </div>
  )
}
