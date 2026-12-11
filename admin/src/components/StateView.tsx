import { Button, Result, Spin } from 'antd'

interface StateViewProps {
  loading?: boolean
  error?: string | null
  empty?: boolean
  emptyText?: string
  onRetry?: () => void
  children?: React.ReactNode
}

export function StateView({ loading, error, empty, emptyText = '暂无数据', onRetry, children }: StateViewProps) {
  if (loading) return <div className="state-view"><Spin size="large" /></div>
  if (error) {
    return (
      <Result
        status="error"
        title="内容加载失败"
        subTitle={error}
        extra={onRetry ? <Button onClick={onRetry}>重试</Button> : undefined}
      />
    )
  }
  if (empty) return <Result status="info" title={emptyText} />
  return children
}
