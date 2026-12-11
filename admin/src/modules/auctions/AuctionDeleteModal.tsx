import { useState } from 'react'
import { Alert, App, Descriptions, Input, Modal } from 'antd'
import { callAdmin } from '../../api/admin'

export interface AuctionDeletionSummary {
  session: { id: string; name: string; status: string }
  counts: {
    teams: number
    players: number
    lots: number
    bids: number
    pointLedger: number
    roster: number
    events: number
    livePublic: number
  }
  relatedDocuments: number
  totalDocuments: number
  deletable: boolean
  blockingReason: string
}

interface AuctionDeleteModalProps {
  summary: AuctionDeletionSummary
  onCancel: () => void
  onDeleted: () => void
}

export function AuctionDeleteModal({ summary, onCancel, onDeleted }: AuctionDeleteModalProps) {
  const { message } = App.useApp()
  const [confirmName, setConfirmName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { session, counts } = summary
  const countItems = [
    ['队长账户', counts.teams],
    ['拍卖选手', counts.players],
    ['拍品', counts.lots],
    ['报价', counts.bids],
    ['积分流水', counts.pointLedger],
    ['临时阵容', counts.roster],
    ['拍卖事件', counts.events],
    ['公开实时状态', counts.livePublic]
  ]

  async function remove() {
    setDeleting(true)
    setError(null)
    try {
      await callAdmin('deleteAuctionSession', { sessionId: session.id, confirmName: confirmName.trim() })
      message.success(`拍卖场次「${session.name}」已删除`)
      onDeleted()
      onCancel()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '拍卖场次删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Modal
      title={`永久删除「${session.name}」`}
      open
      onCancel={onCancel}
      onOk={remove}
      okText="永久删除"
      okButtonProps={{ danger: true, disabled: confirmName.trim() !== session.name || !summary.deletable }}
      confirmLoading={deleting}
      cancelButtonProps={{ disabled: deleting }}
      closable={!deleting}
      maskClosable={!deleting}
      keyboard={!deleting}
      width={640}
    >
      <Alert
        type="error"
        showIcon
        message="此操作不可恢复"
        description={`将删除场次本身及以下 ${summary.relatedDocuments} 条关联文档。`}
        style={{ marginBottom: 16 }}
      />
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      {!summary.deletable && <Alert type="error" showIcon message="暂时不能删除该场次" description={summary.blockingReason} style={{ marginBottom: 16 }} />}
      <Descriptions
        bordered
        size="small"
        column={2}
        style={{ marginBottom: 16 }}
        items={countItems.map(([label, value]) => ({
          key: String(label),
          label: String(label),
          children: String(value)
        }))}
      />
      <p className="muted">正式战队成员、选手资料、游戏 ID、当前身价、身价流水、其他拍卖场次和历史审计日志都会保留。</p>
      <p>请输入完整场次名称 <strong>{session.name}</strong> 以确认删除：</p>
      <Input
        value={confirmName}
        maxLength={80}
        disabled={deleting}
        placeholder={session.name}
        onChange={(event) => setConfirmName(event.target.value)}
        onPressEnter={() => { if (confirmName.trim() === session.name && !deleting) void remove() }}
      />
    </Modal>
  )
}
