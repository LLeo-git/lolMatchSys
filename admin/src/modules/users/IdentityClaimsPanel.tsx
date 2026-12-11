import { useCallback, useEffect, useState } from 'react'
import { App, Button, Input, Modal, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type { IdentityClaim, IdentityClaimReviewResult, ListResult } from '../../api/types'
import { StateView } from '../../components/StateView'
import { formatDateTime } from '../../utils/time'

type ReviewTarget = { claim: IdentityClaim; decision: 'approved' | 'rejected' }

export function IdentityClaimsPanel() {
  const { message } = App.useApp()
  const [status, setStatus] = useState('pending')
  const [items, setItems] = useState<IdentityClaim[]>([])
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [target, setTarget] = useState<ReviewTarget | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async (append = false, offset = 0) => {
    setLoading(true)
    setError(null)
    try {
      const result = await callAdmin<ListResult<IdentityClaim>>('listIdentityClaims', { status, offset, limit: 50 })
      setItems((current) => append ? [...current, ...result.items] : result.items)
      setNextOffset(result.nextOffset)
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : '认领申请加载失败')
    } finally {
      setLoading(false)
    }
  }, [status])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  function openReview(claim: IdentityClaim, decision: ReviewTarget['decision']) {
    setReason('')
    setTarget({ claim, decision })
  }

  async function review() {
    if (!target) return
    setSaving(true)
    try {
      await callAdmin<IdentityClaimReviewResult>('reviewIdentityClaim', {
        claimId: target.claim.id,
        decision: target.decision,
        reason: reason.trim() || undefined
      })
      message.success(target.decision === 'approved' ? '已通过认领并合并资料' : '已拒绝认领申请')
      setTarget(null)
      await load()
    } catch (reasonValue) {
      message.error(reasonValue instanceof Error ? reasonValue.message : '审核失败')
      return Promise.reject(reasonValue)
    } finally {
      setSaving(false)
    }
  }

  const columns: ColumnsType<IdentityClaim> = [
    { title: '召唤师 ID', dataIndex: 'displayGameId', width: 210 },
    { title: '代建资料', dataIndex: ['managedPlayer', 'nickname'], width: 150 },
    { title: '申请人', dataIndex: ['claimantPlayer', 'nickname'], width: 160, render: (_, row) => row.claimantPlayer?.nickname || row.claimantPlayer?.gameId || '未知用户' },
    {
      title: '关联数据', width: 220,
      render: (_, row) => `报名 ${row.counts.registrations || 0} · 出场 ${row.counts.gameParticipants || 0} · 拍卖 ${row.counts.auctionPlayers || 0}`
    },
    {
      title: '冲突', width: 130,
      render: (_, row) => {
        const conflicts = row.conflictSummary
        const hasConflict = Boolean(conflicts.existingGameId
          || conflicts.registrationTournamentIds?.length
          || conflicts.teamTournamentIds?.length
          || conflicts.auctionSessionIds?.length)
        return hasConflict ? <Tag color="red">需人工处理</Tag> : <Tag color="green">无</Tag>
      }
    },
    { title: '申请时间', dataIndex: 'createdAt', width: 170, render: formatDateTime },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: (value) => <Tag color={value === 'approved' ? 'green' : value === 'rejected' ? 'red' : 'gold'}>{value === 'approved' ? '已通过' : value === 'rejected' ? '已拒绝' : '待审核'}</Tag>
    },
    {
      title: '操作', width: 210,
      render: (_, row) => row.status === 'pending' && (
        <Space>
          <Button size="small" type="primary" onClick={() => openReview(row, 'approved')}>通过并合并</Button>
          <Button size="small" danger onClick={() => openReview(row, 'rejected')}>拒绝</Button>
        </Space>
      )
    }
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Select
            value={status}
            style={{ width: 160 }}
            onChange={setStatus}
            options={[
              { value: 'pending', label: '待审核' },
              { value: 'approved', label: '已通过' },
              { value: 'rejected', label: '已拒绝' },
              { value: 'all', label: '全部申请' }
            ]}
          />
          <Button onClick={() => load()}>刷新</Button>
        </Space>
      </div>
      <StateView loading={loading && !items.length} error={error} onRetry={() => load()} empty={!items.length} emptyText="暂无认领申请">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={items} pagination={false} scroll={{ x: 1380 }} />
        </div>
        {nextOffset !== null && <Button style={{ marginTop: 16 }} loading={loading} onClick={() => load(true, nextOffset)}>加载更多</Button>}
      </StateView>
      <Modal
        title={target?.decision === 'approved' ? '确认通过并合并资料' : '确认拒绝认领申请'}
        open={Boolean(target)}
        onCancel={() => setTarget(null)}
        onOk={review}
        confirmLoading={saving}
        okButtonProps={{ danger: target?.decision === 'rejected' }}
        okText={target?.decision === 'approved' ? '确认合并' : '确认拒绝'}
      >
        {target && (
          <>
            <p>召唤师 ID：{target.claim.displayGameId}</p>
            <p>申请人：{target.claim.claimantPlayer?.nickname || target.claim.claimantPlayer?.gameId}</p>
            {target.decision === 'approved'
              ? <p>通过后，代建资料中的报名、阵容、出场和拍卖记录将迁移到申请人账号，原代建资料会保留合并追溯信息。</p>
              : <p>拒绝后不会改变当前绑定关系，申请人可以重新提交申请。</p>}
            <Input.TextArea rows={3} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="审核说明（选填）" />
          </>
        )}
      </Modal>
    </div>
  )
}
