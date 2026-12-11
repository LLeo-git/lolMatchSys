import { useState } from 'react'
import type { DragEvent as ReactDragEvent, ReactNode } from 'react'
import { Button, Dropdown, Layout, Menu } from 'antd'
import { FileSearchOutlined, HolderOutlined, LogoutOutlined, PlusOutlined, ScheduleOutlined, ShoppingOutlined, SolutionOutlined, TeamOutlined, TrophyOutlined, UndoOutlined, UnorderedListOutlined, UserOutlined } from '@ant-design/icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'

const { Content, Header, Sider } = Layout
const STORAGE_KEY = 'community-esports-admin:menu-order'

const menuPaths = {
  dashboard: '/',
  tournaments: '/tournaments',
  registrations: '/registrations',
  users: '/users',
  teams: '/teams',
  matches: '/matches',
  replays: '/replays',
  auctions: '/auctions',
} as const

type MenuKey = keyof typeof menuPaths

const pageTitles = {
  dashboard: '工作台',
  tournaments: '赛事管理',
  registrations: '报名名单',
  users: '用户名单',
  teams: '战队与分组',
  matches: '赛程管理',
  replays: '回放审核',
  auctions: '拍卖管理',
}

const defaultOrder: MenuKey[] = ['dashboard', 'tournaments', 'registrations', 'users', 'teams', 'matches', 'replays', 'auctions']

function readMenuOrder(): MenuKey[] {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (!stored) return [...defaultOrder]
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return [...defaultOrder]
    const valid = parsed.filter((key): key is MenuKey => typeof key === 'string' && key in menuPaths)
    return valid.length === defaultOrder.length && new Set(valid).size === defaultOrder.length ? valid : [...defaultOrder]
  } catch (error) {
    console.warn('读取导航顺序失败，已恢复默认顺序', error)
    return [...defaultOrder]
  }
}

function saveMenuOrder(order: MenuKey[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(order))
  } catch (error) {
    console.warn('保存导航顺序失败', error)
  }
}

export function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { profile, logout } = useAuth()
  const [menuOrder, setMenuOrder] = useState<MenuKey[]>(readMenuOrder)
  const [draggingKey, setDraggingKey] = useState<MenuKey | null>(null)
  const [overKey, setOverKey] = useState<MenuKey | null>(null)
  const selectedKey = Object.keys(menuPaths).find((key) => key !== 'dashboard' && location.pathname.startsWith(menuPaths[key as MenuKey])) || 'dashboard'
  const menuDefinitions: Record<MenuKey, { icon: ReactNode; label: string }> = {
    dashboard: { icon: <TrophyOutlined />, label: '工作台' },
    tournaments: { icon: <UnorderedListOutlined />, label: '赛事管理' },
    registrations: { icon: <SolutionOutlined />, label: '报名名单' },
    users: { icon: <UserOutlined />, label: '用户名单' },
    teams: { icon: <TeamOutlined />, label: '战队与分组' },
    matches: { icon: <ScheduleOutlined />, label: '赛程管理' },
    replays: { icon: <FileSearchOutlined />, label: '回放审核' },
    auctions: { icon: <ShoppingOutlined />, label: '拍卖管理' },
  }

  function reorderMenuItem(sourceKey: MenuKey, targetKey: MenuKey) {
    if (sourceKey === targetKey) return
    setMenuOrder((current) => {
      const next = [...current]
      const sourceIndex = next.indexOf(sourceKey)
      const targetIndex = next.indexOf(targetKey)
      if (sourceIndex < 0 || targetIndex < 0) return current
      next.splice(sourceIndex, 1)
      const insertIndex = next.indexOf(targetKey)
      next.splice(insertIndex, 0, sourceKey)
      saveMenuOrder(next)
      return next
    })
  }

  function moveMenuItemByOffset(key: MenuKey, offset: number) {
    setMenuOrder((current) => {
      const next = [...current]
      const index = next.indexOf(key)
      const targetIndex = index + offset
      if (index < 0 || targetIndex < 0 || targetIndex >= next.length) return current
      next.splice(index, 1)
      next.splice(targetIndex, 0, key)
      saveMenuOrder(next)
      return next
    })
  }

  function resetMenuOrder() {
    const next = [...defaultOrder]
    setMenuOrder(next)
    saveMenuOrder(next)
  }

  function dragStart(event: ReactDragEvent<HTMLSpanElement>, key: MenuKey) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', key)
    setDraggingKey(key)
  }

  function dragEnd() {
    setDraggingKey(null)
    setOverKey(null)
  }

  return (
    <Layout className="app-shell">
      <Sider width={224} className="app-sider">
        <div className="brand">
          <strong>社区赛事</strong>
          <span>COMMUNITY ESPORTS</span>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          onClick={({ key }) => navigate(menuPaths[key as MenuKey])}
          items={menuOrder.map((key) => {
            const definition = menuDefinitions[key]
            return {
              key,
              icon: definition.icon,
              className: [
                draggingKey === key ? 'menu-dragging' : '',
                overKey === key && draggingKey !== key ? 'menu-drag-over' : '',
              ].filter(Boolean).join(' '),
              label: (
                <span
                  className="menu-item-label"
                  draggable
                  onDragStart={(event) => dragStart(event, key)}
                  onDragEnter={(event) => { event.preventDefault(); setOverKey(key) }}
                  onDragOver={(event) => event.preventDefault()}
                  onDragLeave={() => setOverKey(null)}
                  onDrop={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    if (draggingKey) reorderMenuItem(draggingKey, key)
                    dragEnd()
                  }}
                  onDragEnd={dragEnd}
                >
                  {definition.label}
                  <HolderOutlined
                    className="menu-drag-handle"
                    role="button"
                    tabIndex={0}
                    aria-label={`拖动${definition.label}调整顺序，或使用上下方向键`}
                    title={`拖动${definition.label}调整顺序，或使用上下方向键`}
                    onClick={(event) => { event.preventDefault(); event.stopPropagation() }}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                        event.preventDefault()
                        event.stopPropagation()
                        moveMenuItemByOffset(key, event.key === 'ArrowUp' ? -1 : 1)
                      }
                    }}
                  />
                </span>
              ),
            }
          })}
        />
        <div className="menu-order-tools">
          <span className="menu-order-hint">拖动手柄或按上下键调整顺序</span>
          <Button type="text" size="small" icon={<UndoOutlined />} onClick={resetMenuOrder}>恢复默认顺序</Button>
        </div>
      </Sider>
      <Layout>
        <Header className="app-header">
          <span className="app-header-title">赛事运营管理台</span>
          <Dropdown
            menu={{ items: [{ key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: logout }] }}
          >
            <Button type="text" icon={<UserOutlined />}>{profile?.displayName}</Button>
          </Dropdown>
        </Header>
        <Content className="app-content">
          <div className="page-heading">
            <div>
              <h1>{pageTitles[selectedKey as MenuKey]}</h1>
              <p>{selectedKey === 'users' ? '用户资料与账号数据' : selectedKey === 'teams' || selectedKey === 'matches' ? 'M4：管理阵容、分组与赛程' : selectedKey === 'replays' ? 'M5：回放解析、审核与发布' : '赛事、规则、报名与公开管理'}</p>
            </div>
            {selectedKey === 'tournaments' && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/tournaments/new')}>
                新建赛事
              </Button>
            )}
          </div>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  )
}
