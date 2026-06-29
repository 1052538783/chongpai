'use client';

import { StrictMode } from 'react';
import dynamic from 'next/dynamic';
import App from '../App';

// 仅开发环境挂载调试工作台；生产 build 时 NODE_ENV 为 production，
// 三元的 import('../devtools') 分支为死代码，整个 src/devtools/ 被打包器剥离。
const DevWorkbench = process.env.NODE_ENV === 'production'
  ? null
  : dynamic(() => import('../devtools'), { ssr: false });

export default function HomePage() {
  return (
    <StrictMode>
      <App />
      {DevWorkbench ? <DevWorkbench /> : null}
    </StrictMode>
  );
}
