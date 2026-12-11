import { useCallback, useEffect, useState } from 'react'
import { App, Button, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { Link } from 'react-router-dom'
import { callAdmin } from '../../api/admin'
import type { DashboardData, ListResult, Tournament, TournamentDeletionSummary } from '../../api/types'
import { StateView } from '../../components/StateView'
import { formatDateTime } from '../../utils/time'
import { TournamentDeleteModal } from './TournamentDeleteModal'

const stageLabels = { draft: '草稿', registration: '报名并组队', running: '比赛', finished: '已结束' }

export function TournamentListPage() {
  const { message, modal } = App.useApp()
  const [data, setData] = useState<ListResult<Tournament> | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionId, setActionId] = useState<string | null>(null)
  const [deletionSummary, setDeletionSummary] = useState<TournamentDeletionSummary | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, summary] = await Promise.all([
        callAdmin<ListResult<Tournament>>('listTournaments', { limit: 50 }),
        callAdmin<DashboardData>('getDashboard'),
      ])
      setData(list)
      setDashboard(summary)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function setPinned(tournament: Tournament) {
    setActionId(tournament.id)
    try {
      await callAdmin('setPinnedTournament', { tournamentId: tournament.id })
      message.success(`已置顶「${tournament.name}」`)
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '操作失败')
    } finally {
      setActionId(null)
    }
  }

  function toggleVisibility(tournament: Tournament) {
    const next = tournament.visibility === 'visible' ? 'hidden' : 'visible'
    modal.confirm({
      title: next === 'visible' ? '公开赛事' : '下架赛事',
      content: next === 'visible'
        ? `公开后，游客可在小程序查看「${tournament.name}」。`
        : `下架后，「${tournament.name}」及其公开内容将在小程序隐藏。`,
      okText: next === 'visible' ? '确认公开' : '确认下架',
      okButtonProps: { danger: next === 'hidden' },
      async onOk() {
        setActionId(tournament.id)
        try {
          await callAdmin('setTournamentVisibility', { tournamentId: tournament.id, visibility: next })
          message.success(next === 'visible' ? '赛事已公开' : '赛事已下架')
          await load()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '操作失败')
        } finally {
          setActionId(null)
        }
      },
    })
  }

  async function openDeletion(tournament: Tournament) {
    setActionId(tournament.id)
    try {
      setDeletionSummary(await callAdmin<TournamentDeletionSummary>('getTournamentDeletionSummary', { tournamentId: tournament.id }))
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '删除预检失败')
    } finally {
      setActionId(null)
    }
  }

  const columns: ColumnsType<Tournament> = [
    { title: '赛事名称', dataIndex: 'name', render: (name, row) => <Link to={`/tournaments/${row.id}/edit`}>{name}</Link> },
    { title: '类型', dataIndex: 'type', width: 90, render: (type) => type === 'cup' ? '杯赛' : '内战' },
    { title: '阶段', dataIndex: 'stage', width: 130, render: (stage: Tournament['stage']) => stageLabels[stage] },
    {
      title: '公开状态', dataIndex: 'visibility', width: 120,
      render: (visibility: Tournament['visibility'], row) => (
        <Space size={4}>
          <Tag color={visibility === 'visible' ? 'green' : 'default'}>{visibility === 'visible' ? '已公开' : '已隐藏'}</Tag>
          {dashboard?.pinnedTournamentId === row.id && <Tag color="teal">已置顶</Tag>}
        </Space>
      ),
    },
    { title: '更新时间（北京时间）', dataIndex: 'updatedAt', width: 190, render: formatDateTime },
    {
      title: '操作', key: 'actions', width: 340,
      render: (_, row) => (
        <Space wrap>
          <Link to={`/tournaments/${row.id}/edit`}><Button size="small">编辑</Button></Link>
          <Button size="small" disabled={dashboard?.pinnedTournamentId === row.id} loading={actionId === row.id} onClick={() => setPinned(row)}>置顶</Button>
          <Button size="small" danger={row.visibility === 'visible'} onClick={() => toggleVisibility(row)}>{row.visibility === 'visible' ? '下架' : '公开'}</Button>
          {row.visibility === 'hidden' && <Button size="small" danger loading={actionId === row.id} onClick={() => openDeletion(row)}>删除</Button>}
        </Space>
      ),
    },
  ]

  return (
    <>
      <StateView loading={loading} error={error} onRetry={load} empty={!loading && data?.items.length === 0} emptyText="尚未创建赛事">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={data?.items ?? []} pagination={false} />
        </div>
      </StateView>
      {deletionSummary && (
        <TournamentDeleteModal
          key={deletionSummary.tournament.id}
          summary={deletionSummary}
          onCancel={() => setDeletionSummary(null)}
          onDeleted={() => { void load() }}
        />
      )}
    </>
  )
}
