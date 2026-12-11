import { useCallback, useEffect, useState } from 'react'
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { PlusOutlined } from '@ant-design/icons'
import { callAdmin } from '../../api/admin'
import type { AuctionSession, ListResult, Tournament } from '../../api/types'
import { StateView } from '../../components/StateView'
import { AuctionDeleteModal } from './AuctionDeleteModal'
import type { AuctionDeletionSummary } from './AuctionDeleteModal'
import { createActionId } from '../../utils/action'
import { formatDateTime } from '../../utils/time'
import { useNavigate } from 'react-router-dom'

interface FormValues {
  name: string
  tournamentId: string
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

const statusLabels: Record<AuctionSession['status'], string> = {
  draft: '草稿', ready: '待开始', open_auction: '明标中', dark_auction: '暗标中', completed: '已完成', cancelled: '已取消'
}

const defaults: FormValues = {
  name: '', tournamentId: '', initialPoints: 0, pointsMode: 'formula', matchWinPoints: 1, rosterSize: 5, openDurationSec: 60,
  extensionSec: 10, minIncrement: 1, darkStartPrice: 50, darkDurationSec: 60, reverseDurationSec: 30
}

export function AuctionsPage() {
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const [form] = Form.useForm<FormValues>()
  const [sessions, setSessions] = useState<AuctionSession[]>([])
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [editing, setEditing] = useState<AuctionSession | null>(null)
  const [creating, setCreating] = useState(false)
  const [actionId, setActionId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deletionSummary, setDeletionSummary] = useState<AuctionDeletionSummary | null>(null)
  const pointsMode = Form.useWatch('pointsMode', form)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [sessionResult, tournamentResult] = await Promise.all([
        callAdmin<ListResult<AuctionSession>>('listAuctionSessions', { limit: 50 }),
        callAdmin<ListResult<Tournament>>('listTournaments', { limit: 100 })
      ])
      setSessions(sessionResult.items)
      setTournaments(tournamentResult.items)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '拍卖场次加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  function openCreate() {
    form.setFieldsValue({ ...defaults, tournamentId: tournaments[0]?.id || '' })
    setActionId(createActionId('auction-session'))
    setEditing(null)
    setCreating(true)
  }

  function openEdit(session: AuctionSession) {
    setCreating(false)
    setEditing(session)
    form.setFieldsValue({ name: session.name, tournamentId: session.tournamentId, ...session.config, pointsMode: session.config.pointsMode || 'manual' })
  }

  function closeEditor() {
    setCreating(false)
    setEditing(null)
  }

  async function save() {
    const values = await form.validateFields()
    setSaving(true)
    try {
      const payload = {
        tournamentId: values.tournamentId,
        name: values.name,
        config: {
          initialPoints: values.initialPoints,
          pointsMode: values.pointsMode,
          matchWinPoints: values.matchWinPoints,
          rosterSize: values.rosterSize,
          openDurationSec: values.openDurationSec,
          extensionSec: values.extensionSec,
          minIncrement: values.minIncrement,
          darkStartPrice: values.darkStartPrice,
          darkDurationSec: values.darkDurationSec,
          reverseDurationSec: values.reverseDurationSec
        }
      }
      await callAdmin(editing ? 'updateAuctionSession' : 'createAuctionSession', {
        ...payload,
        ...(editing ? { sessionId: editing.id } : { clientActionId: actionId })
      })
      message.success(editing ? '拍卖场次已保存' : '拍卖场次草稿已创建')
      closeEditor()
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '拍卖场次保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function duplicate(session: AuctionSession) {
    try {
      await callAdmin('duplicateAuctionSession', { sessionId: session.id, clientActionId: createActionId('auction-copy') })
      message.success('已复制为新的草稿场次')
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '复制失败')
    }
  }

  function cancel(session: AuctionSession) {
    let reason = ''
    modal.confirm({
      title: `取消「${session.name}」`,
      content: <Input.TextArea rows={3} maxLength={200} placeholder="取消原因（必填）" onChange={(event) => { reason = event.target.value }} />,
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写取消原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          await callAdmin('cancelAuctionSession', { sessionId: session.id, reason: reason.trim() })
          message.success('拍卖场次已取消')
          await load()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '取消失败')
          return Promise.reject(reasonValue)
        }
      }
    })
  }

  async function openDelete(session: AuctionSession) {
    try {
      const result = await callAdmin<AuctionDeletionSummary>('getAuctionSessionDeletionSummary', { sessionId: session.id })
      setDeletionSummary(result)
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '删除预检失败')
    }
  }

  const tournamentNames = new Map(tournaments.map((item) => [item.id, item.name]))
  const columns: ColumnsType<AuctionSession> = [
    { title: '场次名称', dataIndex: 'name', width: 200 },
    { title: '关联赛事', dataIndex: 'tournamentId', width: 180, render: (value) => tournamentNames.get(value) || value },
    { title: '状态', dataIndex: 'status', width: 100, render: (value) => <Tag color={value === 'draft' ? 'default' : value === 'cancelled' ? 'red' : 'teal'}>{statusLabels[value as AuctionSession['status']]}</Tag> },
    { title: '目标人数', width: 90, render: (_, row) => row.config.rosterSize },
    { title: '初始积分', width: 110, render: (_, row) => `${row.config.initialPoints}w` },
    { title: '明标规则', width: 180, render: (_, row) => `${row.config.openDurationSec} 秒 / 高价重置 ${row.config.extensionSec} 秒` },
    { title: '暗标起拍', width: 100, render: (_, row) => `${row.config.darkStartPrice}w` },
    { title: '更新时间', dataIndex: 'updatedAt', width: 170, render: formatDateTime },
    {
      title: '操作', width: 320,
      render: (_, row) => (
        <Space wrap>
          <Button size="small" type="primary" ghost onClick={() => navigate(`/auctions/${row.id}/control`)}>{row.status === 'draft' ? '准备' : '控制台'}</Button>
          {row.status === 'draft' && <Button size="small" onClick={() => openEdit(row)}>编辑</Button>}
          <Button size="small" onClick={() => duplicate(row)}>复制</Button>
          {['draft', 'ready'].includes(row.status) && <Button size="small" danger onClick={() => cancel(row)}>取消</Button>}
          {['draft', 'ready', 'cancelled', 'completed'].includes(row.status) && <Button size="small" danger onClick={() => openDelete(row)}>删除</Button>}
        </Space>
      )
    }
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate} disabled={!tournaments.length}>新建拍卖场次</Button>
          <Button onClick={load}>刷新</Button>
          <span className="muted">草稿先配置队长与选手；开始后进入控制台。拍卖阵容不会直接修改正式战队。</span>
        </Space>
      </div>
      <StateView loading={loading} error={error} onRetry={load} empty={!sessions.length} emptyText="暂无拍卖场次">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={sessions} pagination={false} scroll={{ x: 1400 }} />
        </div>
      </StateView>
      <Modal
        title={editing ? '编辑拍卖场次' : '新建拍卖场次'}
        open={creating || Boolean(editing)}
        onCancel={closeEditor}
        onOk={save}
        confirmLoading={saving}
        width={760}
      >
        <Form form={form} layout="vertical" initialValues={defaults}>
          <Space size={16} wrap style={{ width: '100%' }}>
            <Form.Item name="name" label="场次名称" rules={[{ required: true, whitespace: true, message: '请输入场次名称' }]} style={{ width: 320 }}>
              <Input maxLength={80} placeholder="例如：冬季选手拍卖" />
            </Form.Item>
            <Form.Item name="tournamentId" label="关联赛事" rules={[{ required: true, message: '请选择赛事' }]} style={{ width: 320 }}>
              <Select options={tournaments.map((item) => ({ value: item.id, label: item.name }))} />
            </Form.Item>
            <Form.Item name="pointsMode" label="初始积分方式" rules={[{ required: true }]}>
              <Select options={[{ value: 'formula', label: '按选手池公式计算' }, { value: 'manual', label: '统一手动设置' }]} />
            </Form.Item>
            <Form.Item name="initialPoints" label="统一手动初始积分（w）" extra="公式模式按选手池计算；手动模式保存时按差额调整未锁定账户并写入流水。" rules={[{ required: true }]}>
              <InputNumber min={0} max={1000000000} precision={0} disabled={pointsMode === 'formula'} />
            </Form.Item>
            <Form.Item name="matchWinPoints" label="每场胜利奖励（w）" rules={[{ required: true }]}>
              <InputNumber min={0} max={1000000} precision={0} />
            </Form.Item>
            <Form.Item name="rosterSize" label="每队拍得人数（正式含队长 ≤ 5）" rules={[{ required: true }]}>
              <InputNumber min={1} max={20} precision={0} />
            </Form.Item>
            <Form.Item name="openDurationSec" label="明标初始时间（秒）" rules={[{ required: true }]}>
              <InputNumber min={10} max={600} precision={0} />
            </Form.Item>
            <Form.Item name="extensionSec" label="高价重置时间（秒）" rules={[{ required: true }]}>
              <InputNumber min={5} max={120} precision={0} />
            </Form.Item>
            <Form.Item name="minIncrement" label="最小加价（w）" rules={[{ required: true }]}>
              <InputNumber min={1} max={1000} precision={0} disabled />
            </Form.Item>
            <Form.Item name="darkStartPrice" label="暗标起拍价（w）" rules={[{ required: true }]}>
              <InputNumber min={0} max={1000000000} precision={0} />
            </Form.Item>
            <Form.Item name="darkDurationSec" label="暗标时间（秒）" rules={[{ required: true }]}>
              <InputNumber min={10} max={3600} precision={0} />
            </Form.Item>
            <Form.Item name="reverseDurationSec" label="选手反选时间（秒）" rules={[{ required: true }]}>
              <InputNumber min={10} max={600} precision={0} />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
      {deletionSummary && (
        <AuctionDeleteModal
          key={deletionSummary.session.id}
          summary={deletionSummary}
          onCancel={() => setDeletionSummary(null)}
          onDeleted={() => { void load() }}
        />
      )}
    </div>
  )
}
