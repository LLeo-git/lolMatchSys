import { useState } from 'react'
import { Alert, App, Descriptions, Input, Modal } from 'antd'
import { callAdmin } from '../../api/admin'
import type { TournamentDeletionSummary } from '../../api/types'

interface TournamentDeleteModalProps {
  summary: TournamentDeletionSummary
  onCancel: () => void
  onDeleted: () => void
}

export function TournamentDeleteModal({ summary, onCancel, onDeleted }: TournamentDeleteModalProps) {
  const { message } = App.useApp()
  const [confirmName, setConfirmName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { tournament, counts } = summary
  const countItems = [
    ['公告', counts.announcements],
    ['报名', counts.registrations],
    ['报名计数', counts.registrationCounters],
    ['战队', counts.teams],
    ['战队成员', counts.teamMembers],
    ['战队邀请', counts.teamInvitations],
    ['分组', counts.groups],
    ['赛程', counts.matches],
    ['对局', counts.games],
    ['对局参与者', counts.gameParticipants],
    ['回放任务', counts.replayJobs],
    ['拍卖场次', counts.auctionSessions],
    ['拍卖队长账户', counts.auctionTeams],
    ['拍卖选手', counts.auctionPlayers],
    ['拍卖拍品', counts.auctionLots],
    ['拍卖报价', counts.auctionBids],
    ['拍卖积分流水', counts.auctionPointLedger],
    ['拍卖身价流水', counts.auctionValueLedger],
    ['拍卖临时阵容', counts.auctionRoster],
    ['拍卖事件', counts.auctionEvents],
    ['拍卖公开实时状态', counts.auctionLivePublic],
    ['回放文件（含历史尝试）', summary.storageFileCount],
  ]

  async function remove() {
    setDeleting(true)
    setError(null)
    try {
      await callAdmin('deleteTournament', { tournamentId: tournament.id, confirmName: confirmName.trim() })
      message.success(`赛事「${tournament.name}」及其关联数据已删除`)
      onDeleted()
      onCancel()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛事删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Modal
      title={`永久删除「${tournament.name}」`}
      open
      onCancel={onCancel}
      onOk={remove}
      okText="永久删除"
      okButtonProps={{ danger: true, disabled: confirmName.trim() !== tournament.name || !summary.deletable }}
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
        description={`将删除赛事本身及以下 ${summary.totalDocuments - 1} 条关联文档，并清理该赛事的私有回放文件。`}
        style={{ marginBottom: 16 }}
      />
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      {!summary.deletable && <Alert type="error" showIcon message="暂时不能删除赛事" description={summary.blockingReason} style={{ marginBottom: 16 }} />}
      <Descriptions
        bordered
        size="small"
        column={2}
        style={{ marginBottom: 16 }}
        items={countItems.map(([label, value]) => ({
          key: String(label),
          label: String(label),
          children: String(value),
        }))}
      />
      <p className="muted">选手资料、游戏 ID 绑定、选手头像、当前身价、其他赛事和历史审计日志都会保留。</p>
      <p>请输入完整赛事名称 <strong>{tournament.name}</strong> 以确认删除：</p>
      <Input
        value={confirmName}
        maxLength={80}
        disabled={deleting}
        placeholder={tournament.name}
        onChange={(event) => setConfirmName(event.target.value)}
        onPressEnter={() => { if (confirmName.trim() === tournament.name && !deleting) void remove() }}
      />
    </Modal>
  )
}
