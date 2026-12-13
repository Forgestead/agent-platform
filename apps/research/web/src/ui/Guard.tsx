import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * 그리기 오류 울타리: 안쪽에서 예외가 나도 그 부분만 안내로 바꾼다(한 화면의 오류로 앱 전체가 사라지지 않게).
 * `resetKey` 가 바뀌면(프로젝트를 바꾸면) 다시 그려 본다.
 */
export class Guard extends Component<
  { readonly name: string; readonly resetKey?: string | number | null; readonly children: ReactNode },
  { readonly error: Error | null; readonly key: string | number | null | undefined }
> {
  override state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(
    props: { readonly resetKey?: string | number | null },
    state: { readonly error: Error | null; readonly key: string | number | null | undefined },
  ) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn(`${this.props.name} 그리기 오류: ${error.message}`, info.componentStack);
  }

  override render() {
    if (this.state.error === null) {
      return this.props.children;
    }
    return (
      <div className="callout err" role="alert" style={{ margin: 12 }}>
        <span>
          {this.props.name}을(를) 그리지 못했습니다: {this.state.error.message}. 새로고침해 보세요.
        </span>
      </div>
    );
  }
}
