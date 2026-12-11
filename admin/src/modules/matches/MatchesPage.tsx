import { useCallback, useEffect, useState } from 'react'
import { App, Alert, Button, DatePicker, Input, Modal, Select, Space, Table, Tag } from 'antd'
import type { Dayjs } from 'dayjs'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type {
  GroupItem,
  ListResult,
  MatchItem,
  StageStandings,
  TeamSummary,
  Tournament,
  TournamentStageInfo,
} from '../../api/types'
import { StateView } from '../../components/StateView'
import { createActionId } from '../../utils/action'
import { beijingDateTimeToIso, formatDateTime, toBeijingDateTime } from '../../utils/time'
import { TournamentPlanWizard } from './TournamentPlanWizard'

type MatchEditor = {
  match: MatchItem | null
  stageId: string
  round: string
  groupId: string
  homeTeamId: string
  awayTeamId: string
  bestOf: MatchItem['bestOf']
  scheduledAt: Dayjs | null
}

export function MatchesPage() {
  const { message, modal } = App.useApp()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tournamentId, setTournamentId] = useState('')
  const [publishStatus, setPublishStatus] = useState('all')
  const [matches, setMatches] = useState<MatchItem[]>([])
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [groups, setGroups] = useState<GroupItem[]>([])
  const [stages, setStages] = useState<TournamentStageInfo[]>([])
  const [stageFilter, setStageFilter] = useState('')
  const [roundFilter, setRoundFilter] = useState('')
  const [standings, setStandings] = useState<StageStandings | null>(null)
  const [standingsLoading, setStandingsLoading] = useState(false)
  const [planWizardOpen, setPlanWizardOpen] = useState(false)
  const [bindingStage, setBindingStage] = useState<TournamentStageInfo | null>(null)
  const [bindingTeamIds, setBindingTeamIds] = useState<string[]>([])
  const [bindingGroups, setBindingGroups] = useState<Record<string, string[]>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editor, setEditor] = useState<MatchEditor | null>(null)
  const [saving, setSaving] = useState(false)
  const [scheduleEditor, setScheduleEditor] = useState<{
    match: MatchItem
    scheduledAt: Dayjs | null
    reason: string
  } | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchScope, setBatchScope] = useState<'stage' | 'round' | 'from'>('stage')
  const [batchRound, setBatchRound] = useState('')
  const [batchFrom, setBatchFrom] = useState('')
  const [batchStartAt, setBatchStartAt] = useState<Dayjs | null>(null)
  const [batchReason, setBatchReason] = useState('')
  const [batchSaving, setBatchSaving] = useState(false)

  const loadTournaments = useCallback(async () => {
    try {
      const list = await callAdmin<ListResult<Tournament>>('listTournaments', { limit: 100 })
      setTournaments(list.items)
      setTournamentId((current) => current || list.items[0]?.id || '')
      if (!list.items.length) setLoading(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛事加载失败')
      setLoading(false)
    }
  }, [])

  const loadData = useCallback(async () => {
    if (!tournamentId) return
    setLoading(true)
    setError(null)
    try {
      const [matchResult, teamResult, groupResult, stageResult] = await Promise.all([
        callAdmin<ListResult<MatchItem>>('listMatches', { tournamentId, publishStatus, limit: 100 }),
        callAdmin<ListResult<TeamSummary>>('listTeams', { tournamentId, status: 'active', limit: 100 }),
        callAdmin<ListResult<GroupItem>>('listGroups', { tournamentId, limit: 100 }),
        callAdmin<ListResult<TournamentStageInfo>>('listStages', { tournamentId }),
      ])
      setMatches(matchResult.items)
      setTeams(teamResult.items)
      setGroups(groupResult.items)
      setStages(stageResult.items)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '对阵加载失败')
    } finally {
      setLoading(false)
    }
  }, [tournamentId, publishStatus])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTournaments() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadTournaments])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadData() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadData])

  function openCreate() {
    setEditor({ match: null, stageId: stageFilter, round: '', groupId: '', homeTeamId: '', awayTeamId: '', bestOf: 1, scheduledAt: null })
  }

  function openEdit(match: MatchItem) {
    setEditor({
      match,
      stageId: match.stageId || '',
      round: match.round,
      groupId: match.groupId || '',
      homeTeamId: match.homeTeamId || '',
      awayTeamId: match.awayTeamId || '',
      bestOf: match.bestOf,
      scheduledAt: toBeijingDateTime(match.scheduledAt),
    })
  }

  async function saveMatch() {
    if (!editor) return
    if (!editor.round.trim()) {
      message.warning('请输入轮次')
      return Promise.reject(new Error('round-required'))
    }
    if (!editor.homeTeamId || !editor.awayTeamId) {
      message.warning('请选择双方战队')
      return Promise.reject(new Error('teams-required'))
    }
    if (editor.homeTeamId === editor.awayTeamId) {
      message.warning('双方不能是同一战队')
      return Promise.reject(new Error('same-team'))
    }
    const scheduledAt = beijingDateTimeToIso(editor.scheduledAt)
    if (!scheduledAt) {
      message.warning('请选择比赛时间')
      return Promise.reject(new Error('time-required'))
    }
    setSaving(true)
    try {
      await callAdmin('saveMatch', {
        matchId: editor.match?.id,
        tournamentId,
        stageId: editor.stageId || null,
        groupId: editor.groupId || null,
        round: editor.round.trim(),
        homeTeamId: editor.homeTeamId,
        awayTeamId: editor.awayTeamId,
        bestOf: editor.bestOf,
        scheduledAt,
        clientActionId: editor.match ? undefined : createActionId('admin-match'),
      })
      message.success('对阵草稿已保存')
      setEditor(null)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
      return Promise.reject(reason)
    } finally {
      setSaving(false)
    }
  }

  function publish(match: MatchItem) {
    modal.confirm({
      title: '发布对阵',
      content: `确定发布「${match.homeTeamName} vs ${match.awayTeamName}」吗？系统将再次检查双方锁定状态和五人阵容。`,
      async onOk() {
        try {
          await callAdmin('publishMatch', { matchId: match.id })
          message.success('对阵已发布')
          await loadData()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '发布失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  function openScheduleEdit(match: MatchItem) {
    setScheduleEditor({
      match,
      scheduledAt: toBeijingDateTime(match.scheduledAt),
      reason: '',
    })
  }

  async function saveScheduleEdit() {
    if (!scheduleEditor) return Promise.reject(new Error('no-editor'))
    const { match } = scheduleEditor
    const published = match.publishStatus === 'published'
    const scheduledAt = beijingDateTimeToIso(scheduleEditor.scheduledAt)
    if (!scheduledAt) {
      message.warning('请选择比赛时间')
      return Promise.reject(new Error('time-required'))
    }
    if (published && !scheduleEditor.reason.trim()) {
      message.warning('已发布对阵必须填写改期原因')
      return Promise.reject(new Error('reason-required'))
    }
    setSaving(true)
    try {
      await callAdmin('rescheduleMatch', {
        matchId: match.id,
        scheduledAt,
        reason: scheduleEditor.reason.trim(),
      })
      message.success('赛程已更新，其他场次时间不受影响')
      setScheduleEditor(null)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
      return Promise.reject(reason)
    } finally {
      setSaving(false)
    }
  }

  function openBatch() {
    const scope = matches.filter((match) => match.stageId === stageFilter
      && !match.isBye
      && match.status === 'scheduled'
      && (!roundFilter || match.roundNo === Number(roundFilter)))
    const earliest = scope
      .map((match) => match.scheduledAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0]
    setBatchScope(roundFilter ? 'round' : 'stage')
    setBatchRound(roundFilter)
    setBatchFrom('')
    setBatchStartAt(earliest ? toBeijingDateTime(earliest) : null)
    setBatchReason('')
    setBatchOpen(true)
  }

  async function submitBatch() {
    if (!stageFilter) return Promise.reject(new Error('stage-required'))
    const startAt = beijingDateTimeToIso(batchStartAt)
    if (!startAt) {
      message.warning('请选择新的首场时间')
      return Promise.reject(new Error('time-required'))
    }
    if (batchScope === 'round' && !batchRound) {
      message.warning('请选择要调整的轮次')
      return Promise.reject(new Error('round-required'))
    }
    if (batchScope === 'from' && !batchFrom) {
      message.warning('请选择起始对阵')
      return Promise.reject(new Error('from-required'))
    }
    if (!batchReason.trim()) {
      message.warning('请填写改期原因')
      return Promise.reject(new Error('reason-required'))
    }
    setBatchSaving(true)
    try {
      const result = await callAdmin<{ updatedCount: number }>('rescheduleStage', {
        stageId: stageFilter,
        roundNo: batchScope === 'round' ? Number(batchRound) : null,
        fromMatchId: batchScope === 'from' ? batchFrom : null,
        startAt,
        reason: batchReason.trim(),
      })
      message.success(`已批量调整 ${result.updatedCount} 场对阵的时间`)
      setBatchOpen(false)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '批量改时间失败')
      return Promise.reject(reason)
    } finally {
      setBatchSaving(false)
    }
  }

  function voidMatch(match: MatchItem) {
    let reason = ''
    modal.confirm({
      title: '作废对阵',
      content: (
        <div>
          <p>作废后公共赛程将不再显示「{match.homeTeamName} vs {match.awayTeamName}」。</p>
          <Input.TextArea rows={3} maxLength={200} placeholder="作废原因（必填）" onChange={(event) => { reason = event.target.value }} />
        </div>
      ),
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写作废原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          await callAdmin('voidMatch', { matchId: match.id, reason: reason.trim() })
          message.success('对阵已作废')
          await loadData()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '作废失败')
          return Promise.reject(reasonValue)
        }
      },
    })
  }

  function publishRound() {
    if (!stageFilter || !roundFilter) return
    modal.confirm({
      title: `发布第 ${roundFilter} 轮`,
      content: '系统将统一预检本轮所有草稿，双方未确定、时间冲突或前序未完成时不会发布。',
      async onOk() {
        try {
          const result = await callAdmin<{ items: MatchItem[] }>('publishStageRound', { stageId: stageFilter, roundNo: Number(roundFilter) })
          message.success(`本轮已发布 ${result.items.length} 场对阵`)
          await loadData()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '整轮发布失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  async function openStandings(groupId?: string) {
    if (!stageFilter) return
    setStandingsLoading(true)
    try {
      setStandings(await callAdmin<StageStandings>('getStageStandings', { stageId: stageFilter, groupId: groupId || null }))
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '积分榜加载失败')
    } finally {
      setStandingsLoading(false)
    }
  }

  async function setPlanStatus(publishStatus: 'published' | 'withdrawn') {
    if (!selectedStage) return
    setSaving(true)
    try {
      await callAdmin('setStagePlanPublishStatus', { stageId: selectedStage.id, publishStatus })
      message.success(publishStatus === 'published' ? '赛程预告已公开' : '赛程预告已撤回')
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '预告状态更新失败')
    } finally {
      setSaving(false)
    }
  }

  async function bindTeams() {
    if (!bindingStage) return
    setSaving(true)
    try {
      if (bindingStage.groups?.length) {
        const bindings = bindingStage.groups.map((group) => ({
          groupId: group.groupId,
          teamIds: bindingGroups[group.groupId] || [],
        }))
        await callAdmin('bindPlanTeams', { stageId: bindingStage.id, bindings })
      } else {
        await callAdmin('bindStageTeams', { stageId: bindingStage.id, teamIds: bindingTeamIds })
      }
      message.success('真实战队已按席位绑定，可继续发布正式对阵')
      setBindingStage(null)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '战队绑定失败')
    } finally {
      setSaving(false)
    }
  }

  async function setPlanBatchStatus(publishStatus: 'published' | 'withdrawn') {
    const planBatchId = selectedStage?.planBatchId
    if (!planBatchId) return
    setSaving(true)
    try {
      const result = await callAdmin<{ stageCount: number }>('setTournamentPlanPublishStatus', { planBatchId, publishStatus })
      message.success(publishStatus === 'published'
        ? `整届预告已公开（${result.stageCount} 个阶段）`
        : '整届预告已撤回')
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '整届预告状态更新失败')
    } finally {
      setSaving(false)
    }
  }

  function redoPlanBatch() {
    const planBatchId = selectedStage?.planBatchId
    if (!planBatchId) return
    modal.confirm({
      title: '整届重做',
      content: '将删除这一批生成的全部阶段和对阵草稿。已正式发布或已完成的对阵会被保护，不会被删除。',
      okButtonProps: { danger: true },
      async onOk() {
        try {
          const result = await callAdmin<{ stageCount: number; matchCount: number }>('deleteTournamentPlan', { planBatchId })
          message.success(`已删除 ${result.stageCount} 个阶段、${result.matchCount} 场对阵`)
          setStageFilter('')
          setRoundFilter('')
          await loadData()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '整届重做失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  function openBinding(stage: TournamentStageInfo) {
    setBindingStage(stage)
    setBindingTeamIds(stage.teamIds || [])
    const initial: Record<string, string[]> = {}
    for (const group of stage.groups || []) initial[group.groupId] = []
    setBindingGroups(initial)
  }

  function confirmDeleteSchedule() {
    if (!tournamentId) return
    const stage = selectedStage || null
    const scopeMatches = stage ? stageMatches : matches
    modal.confirm({
      title: stage ? `删除「${stage.name}」的赛程` : '删除本届全部赛程',
      width: 520,
      content: (
        <div>
          <p>
            {stage
              ? `将删除该阶段的全部对阵和阶段本身（当前共 ${scopeMatches.length} 场）。`
              : `将删除本届全部阶段和全部对阵（当前共 ${stages.length} 个阶段、${scopeMatches.length} 场）。`}
          </p>
          <p className="muted">已正式发布或已完成的对阵会被保护，需要先作废或撤回。删除后无法恢复。</p>
        </div>
      ),
      okText: '确认删除',
      okButtonProps: { danger: true },
      async onOk() {
        try {
          const result = await callAdmin<{ stageCount: number; matchCount: number }>('deleteSchedule', {
            tournamentId,
            stageId: stage?.id || null,
          })
          message.success(`已删除 ${result.stageCount} 个阶段、${result.matchCount} 场对阵`)
          setStageFilter('')
          setRoundFilter('')
          await loadData()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '删除赛程失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  const selectedStage = stages.find((stage) => stage.id === stageFilter)
  const stageMatches = stageFilter ? matches.filter((match) => match.stageId === stageFilter) : matches
  const visibleMatches = roundFilter
    ? stageMatches.filter((match) => match.roundNo === Number(roundFilter))
    : stageMatches
  const editorTeams = editor
    ? teams.filter((team) => editor.groupId ? team.groupId === editor.groupId : !team.groupId)
    : teams

  const columns: ColumnsType<MatchItem> = [
    { title: '阶段', dataIndex: 'stageName', width: 150 },
    { title: '轮次', dataIndex: 'round', width: 130, render: (value, row) => row.roundNo ? `第 ${row.roundNo} 轮` : value },
    { title: '分组', dataIndex: 'groupName', width: 110, render: (value) => value || '未分组' },
    { title: '主队', dataIndex: 'homeTeamName', width: 180 },
    { title: '客队', dataIndex: 'awayTeamName', width: 180 },
    { title: '赛制', dataIndex: 'bestOf', width: 80, render: (value) => `BO${value}` },
    { title: '比赛时间', dataIndex: 'scheduledAt', width: 170, render: formatDateTime },
    { title: '发布状态', dataIndex: 'publishStatus', width: 100, render: (value) => <Tag color={value === 'published' ? 'green' : 'default'}>{value === 'published' ? '已发布' : '草稿'}</Tag> },
    { title: '对阵状态', dataIndex: 'status', width: 100, render: (value) => <Tag color={value === 'void' ? 'red' : value === 'completed' ? 'green' : 'blue'}>{value === 'void' ? '已作废' : value === 'completed' ? '已完成' : '已排期'}</Tag> },
    { title: '作废原因', dataIndex: 'voidReason', width: 160, render: (value) => value || '—' },
    {
      title: '操作',
      width: 220,
      render: (_, row) => (
        <Space wrap>
          {row.status === 'scheduled' && !row.isBye && <Button size="small" onClick={() => openScheduleEdit(row)}>编辑</Button>}
          {row.publishStatus === 'draft' && !row.generated && !row.isBye && <Button size="small" onClick={() => openEdit(row)}>编辑对阵</Button>}
          {row.publishStatus === 'draft' && !row.isBye && <Button size="small" type="primary" onClick={() => publish(row)}>发布</Button>}
          {row.publishStatus === 'published' && row.status === 'scheduled' && <Button danger size="small" onClick={() => voidMatch(row)}>作废</Button>}
        </Space>
      ),
    },
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap size={12}>
          <Select style={{ minWidth: 220 }} placeholder="选择赛事" value={tournamentId || undefined} onChange={setTournamentId} options={tournaments.map((item) => ({ value: item.id, label: item.name }))} />
          <Select value={publishStatus} onChange={setPublishStatus} options={[
            { value: 'all', label: '全部对阵' },
            { value: 'draft', label: '仅草稿' },
            { value: 'published', label: '仅已发布' },
          ]} />
          <Select style={{ minWidth: 180 }} value={stageFilter} onChange={(value) => { setStageFilter(value); setRoundFilter('') }} options={[
            { value: '', label: '全部阶段' },
            ...stages.map((stage) => ({ value: stage.id, label: stage.name })),
          ]} />
          {stageFilter && (
            <Select style={{ minWidth: 120 }} value={roundFilter} onChange={setRoundFilter} options={[
              { value: '', label: '全部轮次' },
              ...[...new Set(stageMatches.map((match) => match.roundNo).filter((value): value is number => value !== null))]
                .sort((a, b) => a - b)
                .map((value) => ({ value: String(value), label: `第 ${value} 轮` })),
            ]} />
          )}
          {stageFilter && roundFilter && <Button onClick={publishRound}>发布本轮</Button>}
          {stageFilter && <Button onClick={openBatch}>批量修改时间</Button>}
          {selectedStage?.format === 'round_robin' && <Button loading={standingsLoading} onClick={() => openStandings()}>积分榜</Button>}
          {selectedStage?.planning && !selectedStage.planBatchId && (
            <>
              <Button loading={saving} onClick={() => setPlanStatus(selectedStage.planPublishStatus === 'published' ? 'withdrawn' : 'published')}>
                {selectedStage.planPublishStatus === 'published' ? '撤回预告' : '发布预告'}
              </Button>
              <Button onClick={() => openBinding(selectedStage)}>绑定真实战队</Button>
            </>
          )}
          {selectedStage?.planBatchId && (
            <>
              <Button
                loading={saving}
                onClick={() => setPlanBatchStatus(selectedStage.planPublishStatus === 'published' ? 'withdrawn' : 'published')}
              >
                {selectedStage.planPublishStatus === 'published' ? '撤回整届预告' : '发布整届预告'}
              </Button>
              <Button onClick={() => openBinding(selectedStage)}>绑定真实战队</Button>
              <Button danger onClick={redoPlanBatch}>整届重做</Button>
            </>
          )}
          <Button type="primary" onClick={() => setPlanWizardOpen(true)}>整届赛程规划</Button>
          <Button onClick={openCreate}>新建特殊对阵</Button>
          <Button danger onClick={confirmDeleteSchedule}>删除赛程</Button>
        </Space>
      </div>
      <StateView loading={loading} error={error} onRetry={loadData} empty={!visibleMatches.length} emptyText="暂无对阵">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={visibleMatches} pagination={false} scroll={{ x: 1600 }} />
        </div>
      </StateView>

      <Modal
        title={editor?.match ? '编辑对阵草稿' : '新建对阵草稿'}
        open={Boolean(editor)}
        onCancel={() => setEditor(null)}
        onOk={saveMatch}
        confirmLoading={saving}
        width={640}
        destroyOnHidden
      >
        {editor && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Select
              style={{ width: '100%' }}
              value={editor.stageId}
              onChange={(value) => setEditor({ ...editor, stageId: value })}
              options={[{ value: '', label: '旧版手工赛程（不关联阶段）' }, ...stages.map((stage) => ({ value: stage.id, label: stage.name }))]}
            />
            <Input value={editor.round} maxLength={60} onChange={(event) => setEditor({ ...editor, round: event.target.value })} placeholder="轮次，例如 小组赛第 1 轮" />
            <Select
              style={{ width: '100%' }}
              value={editor.groupId}
              onChange={(value) => setEditor({ ...editor, groupId: value, homeTeamId: '', awayTeamId: '' })}
              options={[{ value: '', label: '未分组' }, ...groups.map((group) => ({ value: group.id, label: group.name }))]}
            />
            <Select
              style={{ width: '100%' }}
              value={editor.homeTeamId || undefined}
              onChange={(value) => setEditor({ ...editor, homeTeamId: value })}
              showSearch
              optionFilterProp="label"
              placeholder="主队"
              options={editorTeams.map((team) => ({ value: team.id, label: `${team.name}（${team.memberCount} 人，${team.status === 'locked' ? '已锁定' : '组队中'}）` }))}
            />
            <Select
              style={{ width: '100%' }}
              value={editor.awayTeamId || undefined}
              onChange={(value) => setEditor({ ...editor, awayTeamId: value })}
              showSearch
              optionFilterProp="label"
              placeholder="客队"
              options={editorTeams.map((team) => ({ value: team.id, label: `${team.name}（${team.memberCount} 人，${team.status === 'locked' ? '已锁定' : '组队中'}）` }))}
            />
            <Select
              style={{ width: '100%' }}
              value={editor.bestOf}
              onChange={(value) => setEditor({ ...editor, bestOf: value })}
              options={[{ value: 1, label: 'BO1' }, { value: 3, label: 'BO3' }, { value: 5, label: 'BO5' }]}
            />
            <DatePicker
              aria-label="比赛时间（北京时间）"
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              inputReadOnly
              placeholder="请选择比赛时间（北京时间）"
              style={{ width: '100%' }}
              value={editor.scheduledAt}
              onChange={(value) => setEditor({ ...editor, scheduledAt: value })}
            />
            <div className="muted">通过日历选择日期和时间，按北京时间保存</div>
          </Space>
        )}
      </Modal>
      {planWizardOpen && (
        <TournamentPlanWizard
          tournamentId={tournamentId}
          tournamentName={tournaments.find((item) => item.id === tournamentId)?.name || ''}
          onCancel={() => setPlanWizardOpen(false)}
          onDone={() => {
            setPlanWizardOpen(false)
            void loadData()
          }}
        />
      )}
      {standings && (
        <Modal
          title={`${standings.stage.name} · 积分榜`}
          open
          footer={null}
          onCancel={() => setStandings(null)}
          width={760}
        >
          <p className="muted">胜场积 {standings.stage.winPoints} 分；排名依次比较：{standings.tiebreakers.join('、')}。</p>
          {standings.groups?.length > 1 && (
            <Select
              style={{ width: 200, marginBottom: 12 }}
              value={standings.groupId || undefined}
              placeholder="选择分组"
              onChange={(value) => openStandings(value)}
              options={standings.groups.map((group) => ({ value: group.groupId, label: group.name }))}
            />
          )}
          <Table
            rowKey="teamId"
            size="small"
            pagination={false}
            dataSource={standings.items}
            columns={[
              { title: '排名', dataIndex: 'rank', width: 60 },
              { title: '战队', dataIndex: 'teamName' },
              { title: '已赛', dataIndex: 'played', width: 70 },
              { title: '胜', dataIndex: 'wins', width: 60 },
              { title: '负', dataIndex: 'losses', width: 60 },
              { title: '积分', dataIndex: 'points', width: 70 },
              { title: '胜局', dataIndex: 'gameWins', width: 70 },
              { title: '负局', dataIndex: 'gameLosses', width: 70 },
              { title: '净胜局', dataIndex: 'gameDiff', width: 80 },
            ]}
          />
        </Modal>
      )}
      {bindingStage && (
        <Modal
          title={`${bindingStage.name} · 绑定真实战队`}
          open
          onCancel={() => setBindingStage(null)}
          onOk={bindTeams}
          okText="按席位绑定"
          confirmLoading={saving}
          width={bindingStage.groups?.length ? 640 : 520}
          okButtonProps={{
            disabled: bindingStage.groups?.length
              ? bindingStage.groups.some((group) => (bindingGroups[group.groupId] || []).length !== (bindingStage.teamsPerGroup || 0))
              : bindingTeamIds.length !== bindingStage.expectedTeamCount
          }}
        >
          {bindingStage.groups?.length ? (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Alert
                type="info"
                showIcon
                message={`每个分组按席位 1 到 ${bindingStage.teamsPerGroup} 的顺序选择战队`}
                description="绑定只更新参赛席位，不会直接发布正式对阵。后续发布仍会检查锁定状态和五人阵容。"
              />
              {bindingStage.groups.map((group) => {
                const chosen = bindingGroups[group.groupId] || []
                const taken = new Set(
                  Object.entries(bindingGroups)
                    .filter(([groupId]) => groupId !== group.groupId)
                    .flatMap(([, ids]) => ids)
                )
                return (
                  <div key={group.groupId}>
                    <div className="muted" style={{ marginBottom: 4 }}>{group.name}</div>
                    <Select
                      mode="multiple"
                      style={{ width: '100%' }}
                      value={chosen}
                      maxCount={bindingStage.teamsPerGroup || undefined}
                      onChange={(value) => setBindingGroups({ ...bindingGroups, [group.groupId]: value })}
                      options={teams
                        .filter((team) => !taken.has(team.id))
                        .map((team) => ({
                          value: team.id,
                          label: `${team.name}（${team.memberCount} 人，${team.status === 'locked' ? '已锁定' : '组队中'}）`
                        }))}
                      placeholder={`按席位顺序选择 ${bindingStage.teamsPerGroup} 支战队`}
                    />
                  </div>
                )
              })}
            </Space>
          ) : (
            <>
              <Alert
                type="info"
                showIcon
                message={`请按待定战队 1 到 ${bindingStage.expectedTeamCount} 的席位顺序选择战队`}
                description="绑定只更新参赛席位，不会直接发布正式对阵。后续发布仍会检查锁定状态和五人阵容。"
                style={{ marginBottom: 16 }}
              />
              <Select
                mode="multiple"
                style={{ width: '100%' }}
                value={bindingTeamIds}
                maxCount={bindingStage.expectedTeamCount || undefined}
                onChange={setBindingTeamIds}
                options={teams.map((team) => ({
                  value: team.id,
                  label: `${team.name}（${team.memberCount} 人，${team.status === 'locked' ? '已锁定' : '组队中'}）`
                }))}
                placeholder="按席位顺序选择真实战队"
              />
            </>
          )}
        </Modal>
      )}
      {scheduleEditor && (
        <Modal
          title="赛程编辑"
          open
          onCancel={() => setScheduleEditor(null)}
          onOk={saveScheduleEdit}
          okText="保存"
          confirmLoading={saving}
          width={520}
          destroyOnHidden
        >
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="只调整这一场，不会联动其他场次的时间"
              description="如需一起顺延后续比赛，请关闭后使用「批量修改时间」。"
            />
            <div className="muted">
              {scheduleEditor.match.stageName} · {scheduleEditor.match.roundNo ? `第 ${scheduleEditor.match.roundNo} 轮` : scheduleEditor.match.round} · {scheduleEditor.match.homeTeamName} vs {scheduleEditor.match.awayTeamName} · BO{scheduleEditor.match.bestOf}
            </div>
            <DatePicker
              aria-label="比赛时间（北京时间）"
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              inputReadOnly
              placeholder="选择比赛时间（北京时间）"
              style={{ width: '100%' }}
              value={scheduleEditor.scheduledAt}
              onChange={(value) => setScheduleEditor({ ...scheduleEditor, scheduledAt: value })}
            />
            <Input.TextArea
              rows={3}
              maxLength={200}
              placeholder={scheduleEditor.match.publishStatus === 'published' ? '改期原因（必填）' : '改期原因（选填）'}
              value={scheduleEditor.reason}
              onChange={(event) => setScheduleEditor({ ...scheduleEditor, reason: event.target.value })}
            />
          </Space>
        </Modal>
      )}
      {batchOpen && (
        <Modal
          title={`${selectedStage?.name || '阶段'} · 批量修改时间`}
          open
          onCancel={() => setBatchOpen(false)}
          onOk={submitBatch}
          okText="确认调整"
          confirmLoading={batchSaving}
          width={560}
          destroyOnHidden
        >
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="按单场改时间的同一规则批量处理所选范围"
              description="每场保留原有间隔，只把范围内最早一场移到新时间，其余场次等距顺延或提前。已完成、已作废和轮空对阵不动；范围外的场次完全不受影响。"
            />
            <Select
              style={{ width: '100%' }}
              value={batchScope}
              onChange={(value) => setBatchScope(value)}
              options={[
                { value: 'stage', label: '整阶段全部未完成对阵' },
                { value: 'round', label: '仅某一轮' },
                { value: 'from', label: '从某一场起的后续全部对阵' },
              ]}
            />
            {batchScope === 'round' && (
              <Select
                style={{ width: '100%' }}
                value={batchRound || undefined}
                placeholder="选择轮次"
                onChange={(value) => setBatchRound(value)}
                options={[...new Set(stageMatches.map((match) => match.roundNo).filter((value): value is number => value !== null))]
                  .sort((a, b) => a - b)
                  .map((value) => ({ value: String(value), label: `第 ${value} 轮` }))}
              />
            )}
            {batchScope === 'from' && (
              <Select
                style={{ width: '100%' }}
                showSearch
                optionFilterProp="label"
                value={batchFrom || undefined}
                placeholder="选择起始对阵（含该场及其之后的所有未完成对阵）"
                onChange={(value) => {
                  setBatchFrom(value)
                  const anchor = stageMatches.find((match) => match.id === value)
                  if (anchor) setBatchStartAt(toBeijingDateTime(anchor.scheduledAt))
                }}
                options={stageMatches
                  .filter((match) => !match.isBye && match.status === 'scheduled')
                  .sort((left, right) => (left.scheduledAt || '').localeCompare(right.scheduledAt || ''))
                  .map((match) => ({
                    value: match.id,
                    label: `${formatDateTime(match.scheduledAt)} · ${match.homeTeamName} vs ${match.awayTeamName}`,
                  }))}
              />
            )}
            <DatePicker
              aria-label="新的首场时间（北京时间）"
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              inputReadOnly
              placeholder="选择范围内最早一场的新时间（北京时间）"
              style={{ width: '100%' }}
              value={batchStartAt}
              onChange={(value) => setBatchStartAt(value)}
            />
            <Input.TextArea rows={3} maxLength={200} placeholder="改期原因（必填）" value={batchReason} onChange={(event) => setBatchReason(event.target.value)} />
          </Space>
        </Modal>
      )}
    </div>
  )
}
