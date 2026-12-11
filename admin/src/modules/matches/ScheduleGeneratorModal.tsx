import { useState } from 'react'
import { Alert, App, Button, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd'
import type { Dayjs } from 'dayjs'
import { callAdmin } from '../../api/admin'
import type { GroupItem, StageFormat, StageSchedulePreview, TeamSummary, TournamentStageInfo } from '../../api/types'
import { createActionId } from '../../utils/action'
import { beijingDateTimeToIso, formatDateTime } from '../../utils/time'

interface ScheduleGeneratorModalProps {
  tournamentId: string
  teams: TeamSummary[]
  groups: GroupItem[]
  stages: TournamentStageInfo[]
  onCancel: () => void
  onGenerated: (stageId: string) => void
}

export function ScheduleGeneratorModal({ tournamentId, teams, groups, stages, onCancel, onGenerated }: ScheduleGeneratorModalProps) {
  const { message } = App.useApp()
  const [name, setName] = useState('小组赛')
  const [format, setFormat] = useState<Exclude<StageFormat, 'manual'>>('round_robin')
  const [planning, setPlanning] = useState(false)
  const [expectedTeamCount, setExpectedTeamCount] = useState(8)
  const [groupId, setGroupId] = useState(groups[0]?.id || '')
  const [advanceFromStageId, setAdvanceFromStageId] = useState('')
  const [teamIds, setTeamIds] = useState<string[]>([])
  const [bestOf, setBestOf] = useState<1 | 3 | 5>(1)
  const [startAt, setStartAt] = useState<Dayjs | null>(null)
  const [matchDurationMin, setMatchDurationMin] = useState(60)
  const [breakMin, setBreakMin] = useState(15)
  const [venue, setVenue] = useState('')
  const [preview, setPreview] = useState<StageSchedulePreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionId] = useState(() => createActionId('stage-schedule'))

  const eligibleTeams = teams.filter((team) => team.status === 'locked'
    && (format !== 'round_robin' || !groupId || team.groupId === groupId))
  const roundRobinStages = stages.filter((stage) => stage.format === 'round_robin')
  const previewMatches = preview?.rounds.flatMap((round) => round.matches) || []

  function config() {
    return {
      tournamentId,
      name: name.trim(),
      planning,
      expectedTeamCount: planning ? expectedTeamCount : null,
      format,
      groupId: format === 'round_robin' ? groupId : null,
      teamIds: advanceFromStageId ? [] : teamIds,
      advanceFromStageId: advanceFromStageId || null,
      advanceTopN: advanceFromStageId ? 2 : null,
      bestOf,
      startAt: beijingDateTimeToIso(startAt),
      matchDurationMin,
      breakMin,
      venue: venue.trim(),
    }
  }

  function invalidate() {
    setPreview(null)
    setError(null)
  }

  async function createPreview() {
    if (!name.trim() || (!advanceFromStageId && !planning && teamIds.length < 2) || !startAt) {
      setError(planning
        ? '请填写阶段名称、预计队伍数量和开始时间'
        : advanceFromStageId
          ? '请填写阶段名称、晋级来源和开始时间'
          : '请填写阶段名称、至少两支战队和开始时间')
      return
    }
    setLoading(true)
    setError(null)
    try {
      setPreview(await callAdmin<StageSchedulePreview>('previewStageSchedule', config()))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛程预览失败')
    } finally {
      setLoading(false)
    }
  }

  async function generate() {
    setGenerating(true)
    setError(null)
    try {
      const result = await callAdmin<{ stage: { id: string } }>('generateStageSchedule', { ...config(), clientActionId: actionId })
      message.success(planning ? '规划赛程草稿已生成，可发布预告或稍后绑定战队' : advanceFromStageId ? '决赛草稿已生成，循环赛完成后将自动带入前二' : '阶段和赛程草稿已生成')
      onGenerated(result.stage.id)
      onCancel()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛程生成失败')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <Modal
      title="生成赛程"
      open
      onCancel={onCancel}
      width={920}
      footer={[
        <Button key="cancel" onClick={onCancel}>取消</Button>,
        <Button key="preview" loading={loading} onClick={createPreview}>预检并预览</Button>,
        <Button key="generate" type="primary" disabled={!preview} loading={generating} onClick={generate}>批量生成草稿</Button>,
      ]}
    >
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <Form layout="vertical">
        <Space size={12} wrap>
          <Form.Item label="赛程模式" style={{ width: 220 }}>
            <Select
              value={planning ? 'planning' : 'teams'}
              options={[
                { value: 'teams', label: '按已锁定战队生成' },
                { value: 'planning', label: '提前规划（战队待定）' }
              ]}
              onChange={(value) => {
                setPlanning(value === 'planning')
                setAdvanceFromStageId('')
                setTeamIds([])
                invalidate()
              }}
            />
          </Form.Item>
          <Form.Item label="阶段名称" style={{ width: 220 }}>
            <Input value={name} maxLength={60} onChange={(event) => { setName(event.target.value); invalidate() }} />
          </Form.Item>
          <Form.Item label="赛制" style={{ width: 180 }}>
            <Select
              value={format}
              options={[{ value: 'round_robin', label: '单循环' }, { value: 'single_elimination', label: '单败淘汰' }]}
              onChange={(value) => { setFormat(value); setGroupId(value === 'round_robin' ? groups[0]?.id || '' : ''); setAdvanceFromStageId(''); setTeamIds([]); invalidate() }}
            />
          </Form.Item>
          {format === 'round_robin' && (
            <Form.Item label={planning ? '分组（可稍后确定）' : '分组'} style={{ width: 180 }}>
              <Select
                value={groupId || undefined}
                options={[
                  ...(planning ? [{ value: '', label: '暂不指定分组' }] : []),
                  ...groups.map((group) => ({ value: group.id, label: group.name }))
                ]}
                onChange={(value) => { setGroupId(value); setTeamIds([]); invalidate() }}
              />
            </Form.Item>
          )}
          <Form.Item label="默认赛制" style={{ width: 120 }}>
            <Select value={bestOf} options={[1, 3, 5].map((value) => ({ value, label: `BO${value}` }))} onChange={(value) => { setBestOf(value); invalidate() }} />
          </Form.Item>
        </Space>
        {format === 'single_elimination' && !planning && (
          <Form.Item label="签表来源">
            <Select
              value={advanceFromStageId}
              options={[
                { value: '', label: '手动选择战队' },
                ...roundRobinStages.map((stage) => ({ value: stage.id, label: `${stage.name} · 前二晋级` })),
              ]}
              onChange={(value) => {
                setAdvanceFromStageId(value)
                setTeamIds([])
                if (value) setBestOf(5)
                invalidate()
              }}
            />
          </Form.Item>
        )}
        {planning ? (
          <Form.Item label="预计队伍数量（将按席位顺序生成待定战队）">
            <InputNumber
              min={2}
              max={format === 'round_robin' ? 10 : 32}
              precision={0}
              value={expectedTeamCount}
              onChange={(value) => { setExpectedTeamCount(value || 2); invalidate() }}
              style={{ width: 220 }}
            />
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 12 }}
              message="无需选手报名或完整战队即可生成"
              description="预告只公开轮次、时间和待定席位。报名完成后可绑定真实战队，正式对阵发布仍会校验锁定状态和五人阵容。"
            />
          </Form.Item>
        ) : advanceFromStageId ? (
          <Alert
            type="info"
            showIcon
            message="循环赛前二自动进入决赛"
            description="来源阶段的非轮空对阵全部发布并完成后，第 1、2 名将自动带入。未完成前双方显示待定且不能发布；撤回成绩会重算未发布决赛，已发布或已完成的决赛不会被自动覆盖。"
            style={{ marginBottom: 24 }}
          />
        ) : (
          <Form.Item label={format === 'single_elimination' ? '参赛战队（按选择顺序作为种子）' : '参赛战队（仅显示已锁定且属于该分组的战队）'}>
            <Select
              mode="multiple"
              value={teamIds}
              options={eligibleTeams.map((team) => ({ value: team.id, label: `${team.name}（${team.memberCount} 人）` }))}
              onChange={(value) => { setTeamIds(value); invalidate() }}
              placeholder="至少选择两支战队"
            />
          </Form.Item>
        )}
        <Space size={12} wrap>
          <Form.Item label="开始时间（北京时间）" style={{ width: 240 }}>
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              inputReadOnly
              style={{ width: '100%' }}
              value={startAt}
              onChange={(value) => { setStartAt(value); invalidate() }}
            />
          </Form.Item>
          <Form.Item label="单场预计时长（分钟）">
            <InputNumber min={15} max={360} value={matchDurationMin} onChange={(value) => { setMatchDurationMin(value || 60); invalidate() }} />
          </Form.Item>
          <Form.Item label="场间缓冲（分钟）">
            <InputNumber min={0} max={120} value={breakMin} onChange={(value) => { setBreakMin(value ?? 15); invalidate() }} />
          </Form.Item>
          <Form.Item label="场地（选填）" style={{ width: 200 }}>
            <Input value={venue} maxLength={80} onChange={(event) => { setVenue(event.target.value); invalidate() }} />
          </Form.Item>
        </Space>
      </Form>
      {preview && (
        <>
          <Alert
            type="success"
            showIcon
            message={`预检通过：${preview.rounds.length} 轮，${previewMatches.length} 场（含轮空）`}
            style={{ marginBottom: 16 }}
          />
          <Table
            rowKey="key"
            size="small"
            pagination={false}
            scroll={{ y: 300 }}
            dataSource={previewMatches}
            columns={[
              { title: '轮次', dataIndex: 'roundNo', width: 80, render: (value) => `第 ${value} 轮` },
              { title: '主队', dataIndex: 'homeTeamName' },
              { title: '客队', dataIndex: 'awayTeamName' },
              { title: '赛制', dataIndex: 'bestOf', width: 80, render: (value) => `BO${value}` },
              { title: '时间', dataIndex: 'scheduledAt', width: 170, render: formatDateTime },
              { title: '说明', dataIndex: 'isBye', width: 80, render: (value) => value ? <Tag>轮空</Tag> : '—' },
            ]}
          />
        </>
      )}
    </Modal>
  )
}
