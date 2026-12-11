import { useCallback, useEffect, useState } from 'react'
import { Button, Input, Space, Table, Tabs } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type { AdminPlayerProfile, ListResult } from '../../api/types'
import { PlayerProfileModal } from '../../components/PlayerProfileModal'
import { IdentityClaimsPanel } from './IdentityClaimsPanel'
import { StateView } from '../../components/StateView'
import { formatDateTime } from '../../utils/time'

const positionLabels = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

export function UsersPage() {
  const [items, setItems] = useState<AdminPlayerProfile[]>([])
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editorPlayerId, setEditorPlayerId] = useState<string | null>(null)

  const loadUsers = useCallback(async (append = false, offset = 0) => {
    setLoading(true)
    setError(null)
    try {
      const result = await callAdmin<ListResult<AdminPlayerProfile>>('listPlayers', {
        search: search || undefined,
        offset,
        limit: 50,
      })
      setItems((current) => append ? [...current, ...result.items] : result.items)
      setNextOffset(result.nextOffset)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '用户名单加载失败')
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadUsers() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadUsers])

  const columns: ColumnsType<AdminPlayerProfile> = [
    { title: '游戏 ID', dataIndex: 'gameId', render: (value) => value || '未绑定游戏 ID' },
    { title: '昵称', dataIndex: 'nickname' },
    { title: '主位置', dataIndex: 'primaryPosition', render: (value) => positionLabels[value as keyof typeof positionLabels] || '—' },
    { title: '副位置', dataIndex: 'secondaryPosition', render: (value) => positionLabels[value as keyof typeof positionLabels] || '—' },
    { title: '当前段位', dataIndex: 'currentRankLabel' },
    { title: '历史最高段位', dataIndex: 'highestRankLabel' },
    { title: '资料更新时间', dataIndex: 'updatedAt', render: formatDateTime },
    { title: '操作', width: 110, render: (_, row) => <Button size="small" onClick={() => setEditorPlayerId(row.id)}>资料修正</Button> },
  ]

  return (
    <div>
      <Tabs
        defaultActiveKey="users"
        items={[
          {
            key: 'users',
            label: '用户名单',
            children: (
              <>
                <div className="panel" style={{ marginBottom: 16 }}>
                  <Space wrap size={12}>
                    <Input
                      style={{ width: 260 }}
                      value={searchInput}
                      onChange={(event) => setSearchInput(event.target.value)}
                      onPressEnter={() => setSearch(searchInput.trim())}
                      placeholder="输入完整游戏 ID"
                    />
                    <Button type="primary" onClick={() => setSearch(searchInput.trim())}>查询</Button>
                    <Button onClick={() => { setSearchInput(''); setSearch('') }}>重置</Button>
                  </Space>
                </div>
                <p className="muted">这里修改所有赛事共用的个人主档；本届报名位置和替补意愿请前往“报名名单”调整。</p>
                <StateView loading={loading && !items.length} error={error} onRetry={() => loadUsers()} empty={!items.length} emptyText="暂无符合条件的用户">
                  <div className="panel" style={{ padding: 0 }}>
                    <Table rowKey="id" columns={columns} dataSource={items} pagination={false} scroll={{ x: 1200 }} />
                  </div>
                  {nextOffset !== null && <Button style={{ marginTop: 16 }} loading={loading} onClick={() => loadUsers(true, nextOffset)}>加载更多</Button>}
                </StateView>
              </>
            )
          },
          { key: 'claims', label: '认领审核', children: <IdentityClaimsPanel /> }
        ]}
      />
      <PlayerProfileModal
        playerId={editorPlayerId}
        open={editorPlayerId !== null}
        onCancel={() => setEditorPlayerId(null)}
        onSaved={() => { void loadUsers() }}
      />
    </div>
  )
}
