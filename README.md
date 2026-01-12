# 快乐小鸡

一个纯前端的点击互动小页面：点击移动小鸡、下蛋、孵化、唧唧叫。

## 玩法

- 点击画面任意位置：小鸡移动到点击处并下蛋
- 鸡蛋约 5 秒后孵化成小鸡
- 小鸡会匀速向左走，并随机发出“唧唧”声（iOS 需要先点击一次才会解锁声音）
- 顶部显示一个奇数计数：1、3、5…（每下一个蛋递增）

## 本地运行

- 直接打开：双击 `index.html` 用浏览器打开
- 静态服务（可选）：

```bash
npx serve .
```

## 部署（Vercel）

这是静态站点，推到 GitHub 后在 Vercel 新建项目即可自动部署。

建议设置：

- Framework Preset：`Other`
- Build Command：留空
- Output Directory：留空（站点根目录）

## 项目结构

- `index.html` 页面入口
- `style.css` 样式
- `game.js` 游戏逻辑与渲染（Canvas + WebAudio）
- `vercel.json` Vercel 静态配置
