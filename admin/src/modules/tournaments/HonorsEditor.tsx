import { useCallback, useEffect, useState } from 'react'
import { App, Button, Input, InputNumber, List, Select, Space, Tag } from 'antd'
import { callAdmin } from '../../api/admin'
import type { HonorItem, ListResult, TeamSummary, Tournament } from '../../api/types'
import { formatDateTime } from '../../utils/time'

const positionLabels: Record<string, string> = { top: '上单', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

export function HonorsEditor({ tournament }: { tournament: Tournament }) {
  const { message, modal } = App.useApp()
  const [items, setItems] = useState<HonorItem[]>([])
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [championTeamId, setChampionTeamId] = useState('')
  const [runnerUpTeamId, setRunnerUpTeamId] = useState('')
  const [finalScore, setFinalScore] = useState('')
  const [cupName, setCupName] = useState(tournament.name)
  const [seasonLabel, setSeasonLabel] = useState(tournament.seasonLabel)
  const [edition, setEdition] = useState<number | null>(tournament.edition)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const [honors, teamResult] = await Promise.all([
        callAdmin<ListResult<HonorItem>>('listHonors', { tournamentId: tournament.id }),
        callAdmin<ListResult<TeamSummary>>('listTeams', { tournamentId: tournament.id, status: 'all', limit: 100 }),
      ])
      setItems(honors.items)
      setTeams(teamResult.items.filter((team) => team.status !== 'disbanded'))
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '冠军档案加载失败')
    }
  }, [tournament.id, message])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function save() {
    if (!championTeamId) {
      message.warning('请选择冠军战队')
      return
    }
    setSaving(true)
    try {
      await callAdmin('saveHonor', {
        tournamentId: tournament.id,
        championTeamId,
        runnerUpTeamId: runnerUpTeamId || null,
        finalScore,
        cupName,
        seasonLabel,
        edition,
      })
      message.success(items.length ? '冠军档案已更新' : '冠军档案已登记')
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  function confirmDelete(item: HonorItem) {
    modal.confirm({
      title: '删除冠军档案',
      content: `将删除「${item.championTeamName}」的冠军记录，删除后无法恢复。`,
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await callAdmin('deleteHonor', { honorId: item.id })
          message.success('冠军档案已删除')
          await load()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '删除失败')
        }
      },
    })
  }

  const teamOptions = teams.map((team) => ({ value: team.id, label: `${team.name}${team.status === 'locked' ? '（已锁定）' : ''}` }))

  return (
    <section className="panel">
      <h2 className="panel-title">冠军档案</h2>
      <p className="muted">每届结束登记一次；阵容按登记时快照保存，之后战队解散也不影响荣誉展示。同一届只保留一条，重复登记会覆盖。</p>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
          <div>
            <div style={{ marginBottom: 4 }}>冠军战队</div>
            <Select style={{ width: '100%' }} placeholder="选择冠军战队" value={championTeamId || undefined} onChange={setChampionTeamId} options={teamOptions} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>亚军战队（可不填）</div>
            <Select allowClear style={{ width: '100%' }} placeholder="选择亚军战队" value={runnerUpTeamId || undefined} onChange={(value) => setRunnerUpTeamId(value || '')} options={teamOptions.filter((option) => option.value !== championTeamId)} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 }}>
          <div>
            <div style={{ marginBottom: 4 }}>决赛比分</div>
            <Input maxLength={20} placeholder="如 3 : 1" value={finalScore} onChange={(event) => setFinalScore(event.target.value)} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>杯名</div>
            <Input maxLength={80} value={cupName} onChange={(event) => setCupName(event.target.value)} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>赛季标签</div>
            <Input maxLength={20} placeholder="如 2026·夏" value={seasonLabel} onChange={(event) => setSeasonLabel(event.target.value)} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>届次</div>
            <InputNumber min={1} max={999} precision={0} style={{ width: '100%' }} value={edition} onChange={(value) => setEdition(value ?? null)} />
          </div>
        </div>
        <Space>
          <Button type="primary" loading={saving} onClick={save}>{items.length ? '更新冠军档案' : '登记冠军'}</Button>
        </Space>
      </Space>
      <List
        style={{ marginTop: 16 }}
        dataSource={items}
        locale={{ emptyText: '本届尚未登记冠军' }}
        renderItem={(item) => (
          <List.Item actions={[<Button key="delete" type="link" danger onClick={() => confirmDelete(item)}>删除</Button>]}>
            <List.Item.Meta
              title={
                <Space wrap>
                  <Tag color="gold">冠军</Tag>
                  <span>{item.championTeamName}</span>
                  {item.runnerUpTeamName && <span className="muted">亚军 {item.runnerUpTeamName}</span>}
                  {item.finalScore && <Tag>{item.finalScore}</Tag>}
                </Space>
              }
              description={
                <>
                  <div>{[item.seasonLabel, item.edition ? `第 ${item.edition} 届` : '', item.cupName].filter(Boolean).join(' · ')}</div>
                  <div>阵容：{item.roster.length ? item.roster.map((member) => `${positionLabels[member.position || ''] || member.position || '未知'} ${member.nickname || member.gameId || '未命名'}`).join('、') : '未记录'}</div>
                  <div className="muted">登记于 {formatDateTime(item.createdAt)}</div>
                </>
              }
            />
          </List.Item>
        )}
      />
    </section>
  )
}
