import { useRef, useState } from 'react'
import { App, Alert, Button, DatePicker, Form, Input, InputNumber, Select, Switch } from 'antd'
import { SaveOutlined } from '@ant-design/icons'
import type { Dayjs } from 'dayjs'
import { callAdmin } from '../../api/admin'
import type { Tournament, TournamentInput } from '../../api/types'
import { beijingDateTimeToIso, toBeijingDateTime } from '../../utils/time'

interface FormValues {
  name: string
  type: Tournament['type']
  category: Tournament['category']
  edition: number | null
  seasonLabel: string
  description: string
  matchDays: string
  stage: Tournament['stage']
  registrationEnabled: boolean
  registrationStartAt: Dayjs | null
  registrationEndAt: Dayjs | null
  teamCount: number
  autoStageEnabled: boolean
  autoAdvanceTeams: boolean
}

export function BasicTournamentForm({ tournament, onSaved }: { tournament: Tournament | null; onSaved: (value: Tournament) => void }) {
  const { message } = App.useApp()
  const [form] = Form.useForm<FormValues>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const actionId = useRef(crypto.randomUUID())
  const initialValues: FormValues = {
    name: tournament?.name ?? '',
    type: tournament?.type ?? 'cup',
    category: tournament?.category ?? ((tournament?.type ?? 'cup') === 'internal' ? 'daily' : 'formal'),
    edition: tournament?.edition ?? null,
    seasonLabel: tournament?.seasonLabel ?? '',
    description: tournament?.description ?? '',
    matchDays: tournament?.matchDays ?? '',
    stage: tournament?.stage ?? 'draft',
    registrationEnabled: tournament?.registrationEnabled ?? false,
    registrationStartAt: toBeijingDateTime(tournament?.registrationStartAt ?? null),
    registrationEndAt: toBeijingDateTime(tournament?.registrationEndAt ?? null),
    teamCount: tournament ? Math.max(...Object.values(tournament.slots)) : 2,
    autoStageEnabled: tournament?.autoStageEnabled ?? false,
    autoAdvanceTeams: tournament?.autoAdvanceTeams ?? true,
  }
  const tournamentType = Form.useWatch('type', form) ?? tournament?.type ?? 'cup'
  const autoStageEnabled = Form.useWatch('autoStageEnabled', form) ?? tournament?.autoStageEnabled ?? false

  async function submit(values: FormValues) {
    setSaving(true)
    setError(null)
    try {
      const input: TournamentInput = {
        name: values.name,
        type: values.type,
        category: values.category,
        edition: values.edition ?? null,
        seasonLabel: values.seasonLabel ?? '',
        description: values.description ?? '',
        matchDays: values.matchDays ?? '',
        stage: values.stage,
        registrationEnabled: values.registrationEnabled,
        registrationStartAt: beijingDateTimeToIso(values.registrationStartAt),
        registrationEndAt: beijingDateTimeToIso(values.registrationEndAt),
        slots: {
          top: values.teamCount,
          jungle: values.teamCount,
          mid: values.teamCount,
          bot: values.teamCount,
          support: values.teamCount,
        },
        autoStageEnabled: values.autoStageEnabled,
        autoAdvanceTeams: values.autoAdvanceTeams,
      }
      const saved = await callAdmin<Tournament>('saveTournament', {
        tournamentId: tournament?.id ?? null,
        input: input as unknown as Record<string, unknown>,
        clientActionId: actionId.current,
      })
      message.success(tournament ? '赛事已保存' : '赛事已创建，可继续编辑规则和公告')
      onSaved(saved)
    } catch (reason) {
      const errorText = reason instanceof Error ? reason.message : '保存失败'
      setError(errorText)
      message.error(errorText)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel">
      <h2 className="panel-title">基础信息</h2>
      {error && <Alert type="error" showIcon message="赛事保存失败" description={error} style={{ marginBottom: 20 }} />}
      <Form<FormValues>
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onFinish={submit}
        onFinishFailed={({ errorFields }) => setError(errorFields[0]?.errors[0] || '请检查表单内容')}
      >
        <Form.Item name="name" label="赛事名称" rules={[{ required: true, whitespace: true, message: '请输入赛事名称' }, { max: 80 }]}>
          <Input placeholder="例如：社区冬季杯" />
        </Form.Item>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
          <Form.Item name="type" label="赛事类型" rules={[{ required: true }]}>
            <Select options={[{ value: 'cup', label: '杯赛' }, { value: 'internal', label: '内战' }]} />
          </Form.Item>
          <Form.Item name="stage" label="赛事阶段" rules={[{ required: true }]} extra="「报名并组队」阶段同时开放报名与组队；报名截止时间只影响报名">
            <Select options={[
              { value: 'draft', label: '草稿' }, { value: 'registration', label: '报名并组队' },
              { value: 'running', label: '比赛' }, { value: 'finished', label: '已结束' },
            ]} />
          </Form.Item>
          <Form.Item name="registrationEnabled" label="报名开关（本阶段仅保存配置）" valuePropName="checked">
            <Switch checkedChildren="开" unCheckedChildren="关" />
          </Form.Item>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
          <Form.Item name="category" label="赛事类别" extra="首页赛程筛选用">
            <Select options={[{ value: 'fun', label: '娱乐杯' }, { value: 'daily', label: '每日内战' }, { value: 'formal', label: '正赛' }]} />
          </Form.Item>
          <Form.Item name="edition" label="届次" extra="填 2 即「第 2 届」，可不填">
            <InputNumber min={1} max={999} precision={0} style={{ width: '100%' }} placeholder="可不填" />
          </Form.Item>
          <Form.Item name="seasonLabel" label="赛季标签" extra="如 2026·夏">
            <Input maxLength={20} placeholder="可不填" />
          </Form.Item>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
          <Form.Item name="description" label="赛事描述" extra="一句话介绍，首页首屏使用">
            <Input maxLength={200} placeholder="例如：12 支战队、四组单循环" />
          </Form.Item>
          <Form.Item name="matchDays" label="固定比赛日" extra="例如：每周三至周日 20:00">
            <Input maxLength={60} placeholder="可不填" />
          </Form.Item>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
          <Form.Item name="registrationStartAt" label="报名开始时间（北京时间）">
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              placeholder="选择报名开始时间"
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item name="registrationEndAt" label="报名截止时间（北京时间）">
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              placeholder="选择报名截止时间"
              style={{ width: '100%' }}
            />
          </Form.Item>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 16 }}>
          <Form.Item
            name="teamCount"
            label="队伍数量（支）"
            dependencies={['type']}
            extra={tournamentType === 'internal'
              ? '内战至少 2 支队伍；每个位置名额均等于队伍数量。'
              : '每个位置的可报名人数均等于队伍数量。'}
            rules={[
              { required: true, message: '请输入队伍数量' },
              {
                type: 'number',
                min: tournamentType === 'internal' ? 2 : 0,
                message: tournamentType === 'internal' ? '内战至少需要 2 支队伍' : '队伍数量不能小于 0',
              },
            ]}
          >
            <InputNumber
              min={tournamentType === 'internal' ? 2 : 0}
              max={999}
              precision={0}
              style={{ width: '100%' }}
            />
          </Form.Item>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
          <Form.Item name="autoStageEnabled" label="自动推进阶段" valuePropName="checked" extra="只向前推进，结束阶段仍由管理员确认">
            <Switch checkedChildren="自动" unCheckedChildren="手动" />
          </Form.Item>
          <Form.Item name="autoAdvanceTeams" label="战队就绪进入比赛" valuePropName="checked" extra="要求全部锁定、五人完整且已生成赛程">
            <Switch disabled={!autoStageEnabled} checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
        </div>
        <div className="form-actions">
          <Button type="primary" htmlType="button" icon={<SaveOutlined />} loading={saving} onClick={() => form.submit()}>保存赛事</Button>
        </div>
      </Form>
    </section>
  )
}
