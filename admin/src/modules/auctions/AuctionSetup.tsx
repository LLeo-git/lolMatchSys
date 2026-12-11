import { useCallback, useEffect, useState } from 'react'
import { Alert, App, Button, InputNumber, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type { AuctionPlayer, AuctionSession, AuctionTeam, ListResult, RegistrationItem, TeamSummary } from '../../api/types'
import { createActionId } from '../../utils/action'

interface Props {
  session: AuctionSession
  teams: AuctionTeam[]
  onChanged: () => Promise<void>
}

export function AuctionSetup({ session, teams, onChanged }: Props) {
  const { message } = App.useApp()
  const [availableTeams, setAvailableTeams] = useState<TeamSummary[]>([])
  const [players, setPlayers] = useState<RegistrationItem[]>([])
  const [imported, setImported] = useState<AuctionPlayer[]>([])
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [manualInitialPoints, setManualInitialPoints] = useState<number | null>(null)
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([])
  const [invalidImportedCount, setInvalidImportedCount] = useState(0)
  const [values, setValues] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [teamResult, registrationResult, importedResult] = await Promise.all([
        callAdmin<ListResult<TeamSummary>>('listTeams', { tournamentId: session.tournamentId, status: 'all', limit: 100 }),
        callAdmin<ListResult<RegistrationItem>>('listRegistrations', { tournamentId: session.tournamentId, status: 'active', limit: 100 }),
        callAdmin<ListResult<AuctionPlayer>>('listAuctionPlayers', { sessionId: session.id, limit: 100 })
      ])
      const eligibleIds = new Set(registrationResult.items.map((item) => item.playerId))
      setAvailableTeams(teamResult.items)
      setPlayers(registrationResult.items)
      setImported(importedResult.items)
      setSelectedPlayerIds(importedResult.items.map((item) => item.playerId).filter((playerId) => eligibleIds.has(playerId)))
      setInvalidImportedCount(importedResult.items.filter((item) => !eligibleIds.has(item.playerId)).length)
      setValues(Object.fromEntries(registrationResult.items.map((item) => [item.playerId, item.auctionValue || 0])))
    } catch (error) {
      message.error(error instanceof Error ? error.message : '准备数据加载失败')
    } finally {
      setLoading(false)
    }
  }, [message, session.id, session.tournamentId])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function addTeam() {
    if (!selectedTeamId) return
    setBusy('team')
    try {
      await callAdmin('createAuctionTeam', { sessionId: session.id, teamId: selectedTeamId, ...(manualInitialPoints === null ? {} : { initialPoints: manualInitialPoints }) })
      setSelectedTeamId('')
      setManualInitialPoints(null)
      message.success('参战队长账户已建立')
      await onChanged()
      await load()
    } catch (error) {
      message.error(error instanceof Error ? error.message : '添加失败')
    } finally {
      setBusy('')
    }
  }

  async function saveValue(player: RegistrationItem) {
    setBusy(`value-${player.playerId}`)
    try {
      await callAdmin('setAuctionPlayerValue', {
        playerId: player.playerId,
        value: values[player.playerId] ?? player.auctionValue ?? 0,
        reason: '拍卖初始身价设置',
        clientActionId: createActionId('auction-value')
      })
      message.success(`已保存 ${player.profile.nickname} 的身价`)
      await load()
    } catch (error) {
      message.error(error instanceof Error ? error.message : '身价保存失败')
    } finally {
      setBusy('')
    }
  }

  async function recalculatePoints() {
    setBusy('recalculate')
    try {
      await callAdmin('recalculateAuctionTeamPoints', { sessionId: session.id })
      message.success('已按当期选手池重算未锁定账户')
      await onChanged()
      await load()
    } catch (error) {
      message.error(error instanceof Error ? error.message : '积分重算失败')
    } finally {
      setBusy('')
    }
  }

  async function importPlayers() {
    if (!selectedPlayerIds.length) {
      message.warning('请至少选择一名本届有效报名选手')
      return
    }
    setBusy('import')
    try {
      await callAdmin('importAuctionPlayers', {
        sessionId: session.id,
        players: selectedPlayerIds.map((playerId) => ({ playerId })),
        clientActionId: createActionId('auction-import')
      })
      message.success('本届报名选手池与随机顺序已生成')
      await onChanged()
      await load()
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入失败')
    } finally {
      setBusy('')
    }
  }

  const captainIds = new Set(teams.map((team) => team.captainPlayerId))
  const existingTeamIds = new Set(teams.map((team) => team.teamId))
  const columns: ColumnsType<RegistrationItem> = [
    { title: '选手', width: 180, render: (_, row) => <div><strong>{row.profile.nickname}</strong><div className="muted">{row.profile.displayGameId || '未绑定游戏 ID'}</div></div> },
    { title: '位置', width: 90, render: (_, row) => row.profile.primaryPosition || '未设置' },
    { title: '段位', width: 150, render: (_, row) => row.profile.currentRankLabel },
    {
      title: '当前身价（w）', width: 260,
      render: (_, row) => (
        <Space>
          <InputNumber min={0} precision={0} value={values[row.playerId] ?? row.auctionValue ?? 0} disabled={captainIds.has(row.playerId)} onChange={(value) => setValues((current) => ({ ...current, [row.playerId]: value ?? 0 }))} />
          <Button size="small" loading={busy === `value-${row.playerId}`} disabled={captainIds.has(row.playerId)} onClick={() => saveValue(row)}>保存</Button>
        </Space>
      )
    },
    { title: '资格', width: 100, render: (_, row) => captainIds.has(row.playerId) ? <Tag>参战队长</Tag> : <Tag color="teal">本届已报名</Tag> }
  ]

  return (
    <div className="auction-setup-grid">
      <section className="panel">
        <div className="auction-section-heading"><div><h2>参战队长</h2><p>按战队队长建立独立积分账户，初始积分来自场次配置。</p></div></div>
        <Space.Compact style={{ width: '100%' }}>
          <Select
            style={{ flex: 1 }} placeholder="选择战队" value={selectedTeamId || undefined}
            options={availableTeams.filter((team) => !existingTeamIds.has(team.id) && team.status !== 'disbanded').map((team) => ({ value: team.id, label: `${team.name} · ${team.captainProfile?.nickname || '队长未知'}` }))}
            onChange={setSelectedTeamId}
          />
          <Button type="primary" loading={busy === 'team'} disabled={!selectedTeamId} onClick={addTeam}>添加</Button>
        </Space.Compact>
        <Space wrap style={{ marginTop: 12 }}>
          <InputNumber min={0} precision={0} placeholder="该队自定义积分（可选）" value={manualInitialPoints} onChange={(value) => setManualInitialPoints(value)} />
          <Button loading={busy === 'recalculate'} onClick={recalculatePoints}>按选手池重算</Button>
        </Space>
        <div className="auction-chip-list">
          {teams.map((team) => <Tag key={team.id} color="teal">{team.teamName} · {team.totalPoints}w{team.manualPointsLocked ? ' · 手动锁定' : team.initialPointsSource === 'formula' ? ' · 公式' : ''}</Tag>)}
        </div>
      </section>
      <section className="panel auction-player-setup">
        <div className="auction-section-heading">
          <div><h2>本届报名选手与身价</h2><p>仅显示本届有效报名的选手。先保存身价，再导入选中选手；导入会替换当前草稿选手池。</p></div>
          <Button type="primary" loading={busy === 'import'} onClick={importPlayers}>导入 {selectedPlayerIds.length} 人</Button>
        </div>
        {invalidImportedCount > 0 && <Alert style={{ marginBottom: 14 }} type="warning" showIcon message={`原选手池包含 ${invalidImportedCount} 名非本届有效报名选手，当前选择已自动排除；重新导入后将移除。`} />}
        <div className="auction-import-summary">已导入 {imported.length} 人 · 本届有效报名 {players.length} 人 · 参战队长不可成为拍品 · 单次最多 100 人</div>
        <Table
          rowKey="playerId" loading={loading} columns={columns} dataSource={players} pagination={false} scroll={{ x: 760, y: 360 }}
          rowSelection={{ selectedRowKeys: selectedPlayerIds, onChange: (keys) => setSelectedPlayerIds(keys.map(String)), getCheckboxProps: (row) => ({ disabled: captainIds.has(row.playerId) }) }}
        />
      </section>
    </div>
  )
}
