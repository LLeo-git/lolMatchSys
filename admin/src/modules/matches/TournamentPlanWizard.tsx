import { useMemo, useState } from 'react'
import { Alert, App, Button, Card, Collapse, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Steps, Table, Tag } from 'antd'
import type { Dayjs } from 'dayjs'
import { callAdmin } from '../../api/admin'
import type { PlanPreviewStage, TournamentPlanPreview } from '../../api/types'
import { createActionId } from '../../utils/action'
import { beijingDateTimeToIso, formatDateTime } from '../../utils/time'

type PlanStageForm = {
  name: string
  format: 'round_robin' | 'single_elimination'
  bestOf: 1 | 3 | 5
  groupCount: number
  teamsPerGroup: number
  advanceTopN: number | null
  advancePairing: 'cross' | 'adjacent'
  roundOrder: 'interleave' | 'by_group'
  startAt: Dayjs | null
  roundStartAt: Array<Dayjs | null>
}

interface TournamentPlanWizardProps {
  tournamentId: string
  tournamentName: string
  onCancel: () => void
  onDone: () => void
}

function defaultStages(): PlanStageForm[] {
  return [
    {
      name: '小组赛',
      format: 'round_robin',
      bestOf: 3,
      groupCount: 2,
      teamsPerGroup: 3,
      advanceTopN: 2,
      advancePairing: 'cross',
      roundOrder: 'interleave',
      startAt: null,
      roundStartAt: [],
    },
    {
      name: '淘汰赛',
      format: 'single_elimination',
      bestOf: 5,
      groupCount: 1,
      teamsPerGroup: 4,
      advanceTopN: null,
      advancePairing: 'cross',
      roundOrder: 'interleave',
      startAt: null,
      roundStartAt: [],
    },
  ]
}

function roundsPerGroup(stage: PlanStageForm): number {
  return stage.teamsPerGroup % 2 === 0 ? stage.teamsPerGroup - 1 : stage.teamsPerGroup
}

function roundCountOf(stage: PlanStageForm): number {
  if (stage.format === 'round_robin') {
    if (stage.roundOrder === 'by_group' && stage.groupCount > 1) return stage.groupCount
    return roundsPerGroup(stage)
  }
  return Math.max(1, Math.ceil(Math.log2(Math.max(stage.teamsPerGroup, 2))))
}

function qualifiedOf(stage: PlanStageForm): number {
  return stage.groupCount * (stage.advanceTopN || 0)
}

const GROUP_LETTERS = 'ABCDEFGHIJKLMNOP'

function groupLabel(index: number): string {
  return `${GROUP_LETTERS[index] || index + 1} 组`
}

function roundExplain(stage: PlanStageForm, rounds: number): string {
  if (stage.format === 'single_elimination') {
    return `共 ${rounds} 轮，一轮 = 一个轮次（第 1 轮是首轮对阵，之后逐轮晋级）`
  }
  const matchesPerGroupRound = Math.floor(stage.teamsPerGroup / 2)
  if (stage.groupCount <= 1) return `共 ${rounds} 轮，每轮 ${matchesPerGroupRound} 场`
  if (stage.roundOrder === 'by_group') {
    const matchesPerGroup = Math.floor((stage.teamsPerGroup * (stage.teamsPerGroup - 1)) / 2)
    const segments = Array.from({ length: stage.groupCount }, (_, index) => `第 ${index + 1} 轮是${groupLabel(index)}`)
    return `共 ${rounds} 轮，轮数 = 分组数：${segments.join('，')}；每轮把这个分组的组内单循环全部打完（${matchesPerGroup} 场，依次进行）`
  }
  return `共 ${rounds} 轮，一轮 = 各组同一轮次的比赛合在一起（本阶段每轮 ${stage.groupCount * matchesPerGroupRound} 场，依次进行）`
}

function slotMinutes(bestOf: number): number {
  return bestOf === 1 ? 60 : bestOf === 5 ? 180 : 120
}

function slotExplain(stage: PlanStageForm): string {
  const hours = slotMinutes(stage.bestOf) / 60
  return `每场比赛按 ${hours} 小时顺延（BO${stage.bestOf}）：下一场在上一场开始 ${hours} 小时后进行，不需要填写单场时长和场间缓冲。`
}

function orderExplain(stage: PlanStageForm): string {
  if (stage.roundOrder === 'by_group') {
    return '轮次按「按组顺序」编排：一轮 = 一个分组的全部组内单循环；先把 A 组打完，再打 B 组……同一轮里只会出现一个分组的比赛。'
  }
  return '轮次按「各组同步」编排：第 1 轮是 A 组第 1 场 + B 组第 1 场，第 2 轮是各组第 2 场……不会先把 A 组全部打完再打 B 组。'
}

export function TournamentPlanWizard({ tournamentId, tournamentName, onCancel, onDone }: TournamentPlanWizardProps) {
  const { message, modal } = App.useApp()
  const [step, setStep] = useState(0)
  const [stages, setStages] = useState<PlanStageForm[]>(defaultStages)
  const [preview, setPreview] = useState<TournamentPlanPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [planPublishStatus, setPlanPublishStatus] = useState<'draft' | 'published'>('draft')
  const [error, setError] = useState<string | null>(null)
  const [actionId, setActionId] = useState(() => createActionId('tournament-plan'))

  const derived = useMemo(() => stages.map((stage, index) => {
    if (index === 0) return stage
    const previous = stages[index - 1]
    return { ...stage, format: 'single_elimination' as const, groupCount: 1, teamsPerGroup: Math.max(2, qualifiedOf(previous)) }
  }), [stages])

  function update(index: number, patch: Partial<PlanStageForm>) {
    setStages((current) => current.map((stage, position) => (position === index ? { ...stage, ...patch } : stage)))
    setPreview(null)
    setError(null)
  }

  function addStage() {
    setStages((current) => {
      const previous = current[current.length - 1]
      const last = { ...previous, advanceTopN: previous.advanceTopN ?? Math.min(2, previous.teamsPerGroup) }
      const next: PlanStageForm = {
        name: `第 ${current.length + 1} 阶段`,
        format: 'single_elimination',
        bestOf: 5,
        groupCount: 1,
        teamsPerGroup: Math.max(2, qualifiedOf(last)),
        advanceTopN: null,
        advancePairing: 'cross',
        roundOrder: 'interleave',
        startAt: null,
        roundStartAt: [],
      }
      return [...current.map((stage, index) => (index === current.length - 1 ? last : stage)), next]
    })
    setPreview(null)
    setError(null)
  }

  function removeStage(index: number) {
    setStages((current) => current.filter((_, position) => position !== index).map((stage, position, list) => (
      position === list.length - 1 ? { ...stage, advanceTopN: null } : stage
    )))
    setPreview(null)
    setError(null)
  }

  function payload() {
    return {
      tournamentId,
      clientActionId: actionId,
      stages: derived.map((stage, index) => ({
        name: stage.name.trim(),
        format: stage.format,
        bestOf: stage.bestOf,
        groupCount: stage.groupCount,
        teamsPerGroup: stage.teamsPerGroup,
        advanceTopN: index === derived.length - 1 ? null : stage.advanceTopN,
        advancePairing: stage.advancePairing,
        roundOrder: stage.roundOrder,
        startAt: beijingDateTimeToIso(stage.startAt),
        roundStartAt: stage.roundStartAt.map((value) => beijingDateTimeToIso(value)),
      })),
    }
  }

  function validateForm(): string | null {
    for (const [index, stage] of derived.entries()) {
      const label = `第 ${index + 1} 个阶段`
      if (!stage.name.trim()) return `${label}需要填写名称`
      if (!stage.startAt) return `${label}需要选择开始时间`
      if (stage.teamsPerGroup < 2) return `${label}每组至少 2 支队伍`
      if (index < derived.length - 1) {
        if (stage.format !== 'round_robin') return `${label}是淘汰赛，不能再晋级到下一阶段`
        if (!stage.advanceTopN || stage.advanceTopN < 1 || stage.advanceTopN > stage.teamsPerGroup) {
          return `${label}的出线名额需要在 1 到 ${stage.teamsPerGroup} 之间`
        }
        if (qualifiedOf(stage) < 2) return `${label}出线队伍不足 2 支`
      }
    }
    return null
  }

  async function runPreview() {
    const invalid = validateForm()
    if (invalid) {
      setError(invalid)
      return
    }
    setLoading(true)
    setError(null)
    try {
      setPreview(await callAdmin<TournamentPlanPreview>('previewTournamentPlan', payload()))
      setStep(1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '整届预览失败')
    } finally {
      setLoading(false)
    }
  }

  async function generate() {
    setGenerating(true)
    setError(null)
    try {
      const result = await callAdmin<TournamentPlanPreview>('generateTournamentPlan', payload())
      setPreview(result)
      setPlanPublishStatus('draft')
      setStep(2)
      message.success('整届赛程草稿已生成')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '生成失败')
    } finally {
      setGenerating(false)
    }
  }

  async function publishPlan() {
    if (!preview) return
    setPublishing(true)
    try {
      await callAdmin('setTournamentPlanPublishStatus', { planBatchId: preview.planBatchId, publishStatus: 'published' })
      setPlanPublishStatus('published')
      message.success('整届赛程预告已公开')
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '预告发布失败')
    } finally {
      setPublishing(false)
    }
  }

  function redo() {
    if (!preview) return
    modal.confirm({
      title: '整届重做',
      content: '将删除这一批生成的全部阶段和对阵草稿，然后回到表单重新填写。已正式发布或已完成的对阵会被保护，不会被删除。',
      okButtonProps: { danger: true },
      async onOk() {
        try {
          await callAdmin('deleteTournamentPlan', { planBatchId: preview.planBatchId })
          message.success('已清空该批次赛程')
          setPreview(null)
          setPlanPublishStatus('draft')
          setActionId(createActionId('tournament-plan'))
          setStep(0)
          onDone()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '重做失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  function stageTitle(stage: PlanPreviewStage) {
    const parts = [stage.format === 'round_robin' ? '组内单循环' : '单败淘汰', `BO${stage.bestOf}`]
    if (stage.format === 'round_robin') parts.push(`${stage.groupCount} 组 × ${stage.teamsPerGroup} 队`)
    else parts.push(`${stage.teamsPerGroup} 队`)
    if (stage.advanceTopN) parts.push(`每组前 ${stage.advanceTopN} 出线`)
    return parts.join(' · ')
  }

  return (
    <Modal
      title={`整届赛程规划 · ${tournamentName}`}
      open
      onCancel={onCancel}
      width={1040}
      footer={[
        <Button key="cancel" onClick={onCancel}>{step === 2 ? '关闭' : '取消'}</Button>,
        step === 0 && <Button key="preview" type="primary" loading={loading} onClick={runPreview}>生成整届预览</Button>,
        step === 1 && <Button key="back" onClick={() => setStep(0)}>返回修改</Button>,
        step === 1 && (
          <Button key="generate" type="primary" loading={generating} disabled={Boolean(preview?.conflicts.length)} onClick={generate}>
            生成整届草稿
          </Button>
        ),
        step === 2 && (
          <Button key="redo" danger onClick={redo}>整届重做</Button>
        ),
        step === 2 && (
          <Button
            key="publish"
            type="primary"
            loading={publishing}
            disabled={planPublishStatus === 'published'}
            onClick={publishPlan}
          >
            {planPublishStatus === 'published' ? '预告已公开' : '发布整届预告'}
          </Button>
        ),
        step === 2 && <Button key="done" onClick={onDone}>完成</Button>,
      ]}
    >
      <Steps
        size="small"
        current={step}
        style={{ marginBottom: 16 }}
        items={[
          { title: '填写赛制' },
          { title: '整届预览' },
          { title: '生成与发布' },
        ]}
      />
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

      {step === 0 && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="每个阶段只填赛制、队伍数量和开始时间，其余全部自动排"
            description="不需要先有战队：先按席位生成待定赛程并发布预告，报名完成后再绑定真实战队。"
          />
          {derived.map((stage, index) => {
            const isLast = index === derived.length - 1
            const rounds = roundCountOf(stage)
            return (
              <Card
                key={index}
                size="small"
                title={`第 ${index + 1} 阶段 · ${stage.name || '未命名'}`}
                extra={derived.length > 1 && (
                  <Button size="small" danger onClick={() => removeStage(index)}>删除阶段</Button>
                )}
              >
                <Form layout="vertical">
                  <Space size={12} wrap>
                    <Form.Item label="阶段名称" style={{ width: 200, marginBottom: 8 }}>
                      <Input
                        value={stage.name}
                        maxLength={60}
                        onChange={(event) => update(index, { name: event.target.value })}
                      />
                    </Form.Item>
                    <Form.Item label="赛制" style={{ width: 160, marginBottom: 8 }}>
                      <Select
                        value={stage.format}
                        disabled={index > 0}
                        options={[
                          { value: 'round_robin', label: '组内单循环' },
                          { value: 'single_elimination', label: '单败淘汰' },
                        ]}
                        onChange={(value) => update(index, {
                          format: value,
                          groupCount: value === 'round_robin' ? Math.max(2, stage.groupCount) : 1,
                        })}
                      />
                    </Form.Item>
                    <Form.Item label="BO" style={{ width: 100, marginBottom: 8 }}>
                      <Select
                        value={stage.bestOf}
                        options={[1, 3, 5].map((value) => ({ value, label: `BO${value}` }))}
                        onChange={(value) => update(index, { bestOf: value })}
                      />
                    </Form.Item>
                    {stage.format === 'round_robin' && (
                      <Form.Item label="分组数量" style={{ width: 120, marginBottom: 8 }}>
                        <InputNumber
                          min={1}
                          max={8}
                          precision={0}
                          value={stage.groupCount}
                          onChange={(value) => update(index, { groupCount: value || 1 })}
                        />
                      </Form.Item>
                    )}
                    <Form.Item label={stage.format === 'round_robin' ? '每组队伍数' : '参赛队伍数'} style={{ width: 140, marginBottom: 8 }}>
                      <InputNumber
                        min={2}
                        max={stage.format === 'round_robin' ? 10 : 32}
                        precision={0}
                        disabled={index > 0}
                        value={stage.teamsPerGroup}
                        onChange={(value) => update(index, { teamsPerGroup: value || 2 })}
                      />
                    </Form.Item>
                    {!isLast && stage.format === 'round_robin' && (
                      <Form.Item label="每组出线名额" style={{ width: 140, marginBottom: 8 }}>
                        <InputNumber
                          min={1}
                          max={stage.teamsPerGroup}
                          precision={0}
                          value={stage.advanceTopN ?? undefined}
                          onChange={(value) => update(index, { advanceTopN: value || null })}
                        />
                      </Form.Item>
                    )}
                    {stage.format === 'round_robin' && stage.groupCount > 1 && (
                      <Form.Item label="轮次编排" style={{ width: 280, marginBottom: 8 }}>
                        <Select
                          value={stage.roundOrder}
                          options={[
                            { value: 'interleave', label: '各组同步（第 1 轮 = 各组第 1 场）' },
                            { value: 'by_group', label: '按组顺序（每轮打完一个分组）' },
                          ]}
                          onChange={(value) => update(index, { roundOrder: value, roundStartAt: [] })}
                        />
                      </Form.Item>
                    )}
                  </Space>
                  <Space size={12} wrap>
                    <Form.Item label="开始时间（第 1 轮，北京时间）" style={{ width: 240, marginBottom: 8 }}>
                      <DatePicker
                        showTime={{ format: 'HH:mm' }}
                        format="YYYY-MM-DD HH:mm"
                        inputReadOnly
                        style={{ width: '100%' }}
                        value={stage.startAt}
                        onChange={(value) => update(index, { startAt: value })}
                      />
                    </Form.Item>
                  </Space>
                  <div className="muted" style={{ marginBottom: 8 }}>
                    {index > 0 && (
                      <div>
                        参赛队伍数自动等于上一阶段出线总数：{stages[index - 1].groupCount} 组 × 前 {stages[index - 1].advanceTopN ?? '—'} = {stage.teamsPerGroup} 支
                      </div>
                    )}
                    <div>{roundExplain(stage, rounds)}；第 1 轮从开始时间起排，后面各轮自动顺排</div>
                    <div>{slotExplain(stage)}</div>
                    {stage.format === 'round_robin' && stage.groupCount > 1 && (
                      <div>{orderExplain(stage)}</div>
                    )}
                  </div>
                  <Collapse
                    size="small"
                    ghost
                    items={[{
                      key: 'advanced',
                      label: '高级设置（选填）：出线配对、后续轮次时间',
                      children: (
                        <Space direction="vertical" size={8} style={{ width: '100%' }}>
                          <Space size={12} wrap>
                            {!isLast && stage.format === 'round_robin' && (
                              <Form.Item label="出线配对" style={{ width: 200, marginBottom: 8 }}>
                                <Select
                                  value={stage.advancePairing}
                                  options={[
                                    { value: 'cross', label: '交叉回避（A1 vs B2）' },
                                    { value: 'adjacent', label: '相邻配对（A1 vs A2）' },
                                  ]}
                                  onChange={(value) => update(index, { advancePairing: value })}
                                />
                              </Form.Item>
                            )}
                          </Space>
                          {rounds > 1 && (
                            <>
                              <div className="muted">
                                后续轮次时间（选填）：填的是「这一轮第一场」的时间，整轮一起顺延；留空就接着上一轮结束时间自动顺排。只有某一轮要单独改天时才需要填。
                              </div>
                              <Space size={12} wrap>
                                {Array.from({ length: rounds - 1 }, (_, offset) => offset + 1).map((roundIndex) => (
                                  <Form.Item key={roundIndex} label={`第 ${roundIndex + 1} 轮第一场`} style={{ width: 200, marginBottom: 8 }}>
                                    <DatePicker
                                      showTime={{ format: 'HH:mm' }}
                                      format="YYYY-MM-DD HH:mm"
                                      inputReadOnly
                                      style={{ width: '100%' }}
                                      value={stage.roundStartAt[roundIndex] ?? null}
                                      onChange={(value) => {
                                        const next = [...stage.roundStartAt]
                                        next[roundIndex] = value
                                        update(index, { roundStartAt: next })
                                      }}
                                    />
                                  </Form.Item>
                                ))}
                              </Space>
                            </>
                          )}
                        </Space>
                      ),
                    }]}
                  />
                </Form>
              </Card>
            )
          })}
          <Button onClick={addStage} disabled={derived.length >= 6}>增加阶段</Button>
        </Space>
      )}

      {step >= 1 && preview && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {preview.conflicts.length > 0 && (
            <Alert type="error" showIcon message="阶段时间冲突" description={preview.conflicts.join('；')} />
          )}
          {preview.stages.map((stage) => (
            <Card key={stage.stageId} size="small" title={`${stage.name} · ${stageTitle(stage)}`}>
              <div className="muted" style={{ marginBottom: 8 }}>
                {formatDateTime(stage.startAt)} 至 {formatDateTime(stage.endAt)}
                {stage.groups.length > 1 ? ` · ${stage.groups.map((group) => group.name).join('、')}` : ''}
              </div>
              {stage.warnings.map((warning) => (
                <Alert key={warning} type="warning" showIcon message={warning} style={{ marginBottom: 8 }} />
              ))}
              <Table
                rowKey="key"
                size="small"
                pagination={false}
                dataSource={stage.rounds.flatMap((round) => round.matches.map((match) => ({
                  ...match,
                  roundNo: round.roundNo,
                  roundLabel: round.label || `第 ${round.roundNo} 轮`
                })))}
                columns={[
                  { title: '轮次', dataIndex: 'roundLabel', width: 160 },
                  { title: '分组', dataIndex: 'groupName', width: 90, render: (value) => value || '—' },
                  { title: '主队', dataIndex: 'homeLabel' },
                  { title: '客队', dataIndex: 'awayLabel' },
                  { title: '赛制', dataIndex: 'bestOf', width: 70, render: (value) => `BO${value}` },
                  { title: '时间', dataIndex: 'scheduledAt', width: 160, render: formatDateTime },
                  { title: '说明', dataIndex: 'isBye', width: 70, render: (value) => (value ? <Tag>轮空</Tag> : '—') },
                ]}
              />
            </Card>
          ))}
        </Space>
      )}

      {step === 2 && preview && (
        <Alert
          type="success"
          showIcon
          style={{ marginTop: 16 }}
          message="整届赛程草稿已生成"
          description="现在可以发布整届预告（小程序赛程页会显示待定席位），报名完成后再回到赛程管理为每个分组绑定真实战队。发现填错可以整届重做。"
        />
      )}
    </Modal>
  )
}
