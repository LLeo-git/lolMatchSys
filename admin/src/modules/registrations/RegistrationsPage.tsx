import { useCallback, useEffect, useState } from 'react'
import { UserAddOutlined, UsergroupAddOutlined } from '@ant-design/icons'
import { App, Button, Card, Input, Select, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type {
  ListResult,
  RegistrationCenter,
  RegistrationExport,
  RegistrationItem,
  Tournament,
} from '../../api/types'
import { StateView } from '../../components/StateView'
import { formatDateTime } from '../../utils/time'
import { RegistrationBatchCreateModal } from './RegistrationBatchCreateModal'
import { RegistrationCreateModal } from './RegistrationCreateModal'
import { RegistrationEditModal } from './RegistrationEditModal'

const positionLabels = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }
const positionOptions = Object.entries(positionLabels).map(([value, label]) => ({ value, label }))

export function RegistrationsPage() {
  const { message, modal } = App.useApp()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tournamentId, setTournamentId] = useState('')
  const [status, setStatus] = useState<'active' | 'withdrawn'>('active')
  const [position, setPosition] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<RegistrationCenter | null>(null)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [editingRegistration, setEditingRegistration] = useState<RegistrationItem | null>(null)
  const [creatingRegistration, setCreatingRegistration] = useState(false)
  const [batchCreating, setBatchCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  const loadRegistrations = useCallback(async (append = false, offset = 0) => {
    if (!tournamentId) return
    setLoading(true)
    setError(null)
    try {
      const result = await callAdmin<RegistrationCenter>('listRegistrations', {
        tournamentId,
        status,
        position: position || undefined,
        search: search || undefined,
        offset,
        limit: 50,
      })
      setData((current) => append && current
        ? { ...result, items: [...current.items, ...result.items] }
        : result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '报名名单加载失败')
    } finally {
      setLoading(false)
    }
  }, [tournamentId, status, position, search])

  const loadMore = useCallback(() => {
    if (data?.nextOffset !== null && data?.nextOffset !== undefined) {
      return loadRegistrations(true, data.nextOffset)
    }
  }, [data, loadRegistrations])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTournaments() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadTournaments])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadRegistrations() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadRegistrations])

  async function exportCsv() {
    if (!tournamentId) return
    setExporting(true)
    try {
      const result = await callAdmin<RegistrationExport>('exportRegistrations', {
        tournamentId,
        status,
        position: position || undefined,
        search: search || undefined,
      })
      const url = URL.createObjectURL(new Blob([result.content], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = result.fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
      message.success(`已导出 ${result.rowCount} 条报名记录`)
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }

  function withdraw(item: RegistrationItem) {
    let reason = ''
    modal.confirm({
      title: '代撤回报名',
      content: (
        <div>
          <p>将撤回「{item.profile.displayGameId}」的报名并立即释放名额。</p>
          <Input.TextArea rows={3} maxLength={200} placeholder="撤回原因（仅管理端可见，必填）" onChange={(event) => { reason = event.target.value }} />
        </div>
      ),
      okText: '确认撤回',
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写撤回原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          await callAdmin('withdrawRegistration', { tournamentId, playerId: item.playerId, reason })
          message.success('报名已撤回，名额已释放')
          await loadRegistrations()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '撤回失败')
          return Promise.reject(reasonValue)
        }
      },
    })
  }

  const registrationOpen = Boolean(data && data.tournament.id === tournamentId && data.tournament.registrationOpen)

  const columns: ColumnsType<RegistrationItem> = [
    { title: '游戏 ID', render: (_, row) => row.profile.displayGameId },
    { title: '昵称', render: (_, row) => row.profile.nickname },
    { title: '段位', render: (_, row) => row.profile.currentRankLabel },
    { title: '主位置', render: (_, row) => positionLabels[row.profile.primaryPosition as keyof typeof positionLabels] || '—' },
    { title: '副位置', render: (_, row) => positionLabels[row.profile.secondaryPosition as keyof typeof positionLabels] || '—' },
    { title: '报名位置', dataIndex: 'position', render: (value) => positionLabels[value as keyof typeof positionLabels] },
    { title: '愿意替补', dataIndex: 'willingSubstitute', render: (value) => value ? '是' : '否' },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === 'active' ? 'green' : 'default'}>{value === 'active' ? '有效' : '已撤回'}</Tag> },
    { title: '回执编号', dataIndex: 'receiptNo', width: 210 },
    { title: '提交时间', dataIndex: 'submittedAt', render: formatDateTime },
    { title: '撤回原因', dataIndex: 'withdrawReason', render: (value) => value || '—' },
    {
      title: '操作', width: 190,
      render: (_, row) => (
        <Space>
          {row.status === 'active' && <Button size="small" onClick={() => setEditingRegistration(row)}>调整报名</Button>}
          {row.status === 'active' && <Button danger size="small" onClick={() => withdraw(row)}>代撤回</Button>}
        </Space>
      ),
    },
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap size={12}>
          <Select
            style={{ minWidth: 240 }}
            placeholder="选择赛事"
            value={tournamentId || undefined}
            onChange={setTournamentId}
            options={tournaments.map((item) => ({ value: item.id, label: item.name }))}
          />
          <Select value={status} onChange={setStatus} options={[{ value: 'active', label: '有效报名' }, { value: 'withdrawn', label: '已撤回' }]} />
          <Select value={position} onChange={setPosition} options={[{ value: '', label: '全部位置' }, ...positionOptions]} />
          <Input
            style={{ width: 240 }}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onPressEnter={() => setSearch(searchInput.trim())}
            placeholder="输入完整游戏 ID"
          />
          <Button type="primary" onClick={() => setSearch(searchInput.trim())}>查询</Button>
          <Button loading={exporting} disabled={!tournamentId} onClick={exportCsv}>导出 CSV</Button>
          <Tooltip title={registrationOpen ? '为选手创建或恢复本届报名' : '仅报名阶段且报名开关和时间窗口开放时可代报名'}>
            <Button
              type="primary"
              icon={<UserAddOutlined />}
              disabled={!registrationOpen}
              onClick={() => setCreatingRegistration(true)}
            >
              代报名
            </Button>
          </Tooltip>
          <Tooltip title={registrationOpen ? '一次为多位选手创建或恢复本届报名' : '仅报名阶段且报名开关和时间窗口开放时可代报名'}>
            <Button
              icon={<UsergroupAddOutlined />}
              disabled={!registrationOpen}
              onClick={() => setBatchCreating(true)}
            >
              批量代报名
            </Button>
          </Tooltip>
        </Space>
      </div>
      <p className="muted">游戏 ID、昵称、主副位置和段位显示当前资料；报名位置为实际报名记录。</p>
      {data && (
        <div className="stats-grid">
          {(Object.keys(positionLabels) as Array<keyof typeof positionLabels>).map((key) => (
            <Card key={key}>
              <span>{positionLabels[key]}</span>
              <strong style={{ display: 'block', marginTop: 8, fontSize: 22 }}>
                {data.positionCounts[key] || 0} / {data.tournament.slots[key] || 0}
              </strong>
            </Card>
          ))}
        </div>
      )}
      <StateView loading={loading && !data} error={error} onRetry={() => loadRegistrations()} empty={Boolean(data && !data.items.length)} emptyText="暂无符合条件的报名">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={data?.items ?? []} pagination={false} scroll={{ x: 1400 }} />
        </div>
        {data?.nextOffset !== null && data?.nextOffset !== undefined && (
          <Button style={{ marginTop: 16 }} loading={loading} onClick={loadMore}>加载更多</Button>
        )}
      </StateView>
      {creatingRegistration && data && (
        <RegistrationCreateModal
          tournament={data.tournament}
          positionCounts={data.positionCounts}
          onCancel={() => setCreatingRegistration(false)}
          onSaved={() => { void loadRegistrations() }}
        />
      )}
      {batchCreating && data && (
        <RegistrationBatchCreateModal
          tournament={data.tournament}
          positionCounts={data.positionCounts}
          onCancel={() => setBatchCreating(false)}
          onSaved={() => { void loadRegistrations() }}
        />
      )}
      {editingRegistration && (
        <RegistrationEditModal
          key={editingRegistration.id}
          item={editingRegistration}
          onCancel={() => setEditingRegistration(null)}
          onSaved={() => { void loadRegistrations() }}
        />
      )}
    </div>
  )
}
