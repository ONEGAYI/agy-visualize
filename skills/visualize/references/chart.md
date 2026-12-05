# 数据图表与配色规范（Chart.js 离线 + CDN 白名单）

## 1. 离线内置 Chart.js（零网络依赖）

Viewer 已将 `chart.js/auto`（v4）预注入为全局 `window.Chart`，已自动注册全部图表类型（柱状、折线、饼图、雷达、散点、气泡等）、坐标轴比例尺与内置插件，**无需手动 `Chart.register`**，也无需引入外链 `<script>`。

### 高度防抖与响应式要点

- 始终用**固定高度的外层容器**包裹 `<canvas>`（例如 `style="position: relative; height: 280px;"`），再开启 `responsive: true, maintainAspectRatio: false`。
- 切勿让 `<canvas>` 在无高度约束的块内配合 `responsive: true` 裸跑，否则可能与 `ResizeObserver` 形成循环撑高。

## 2. 亮暗自适应数据色板

Viewer 在 `:root` 自动维护 6 组高对比度序列色（同时提供 `--chart-1..6` 与 `--viz-series-1..6` 双向别名），宿主切换亮暗主题时会自动更新：

| 序列变量 | 双向别名 | 浅色默认 | 深色默认 |
| :--- | :--- | :--- | :--- |
| `--chart-1` | `--viz-series-1` | `#2563eb` | `#60a5fa` |
| `--chart-2` | `--viz-series-2` | `#059669` | `#34d399` |
| `--chart-3` | `--viz-series-3` | `#d97706` | `#fbbf24` |
| `--chart-4` | `--viz-series-4` | `#7c3aed` | `#a78bfa` |
| `--chart-5` | `--viz-series-5` | `#db2777` | `#f472b6` |
| `--chart-6` | `--viz-series-6` | `#0891b2` | `#22d3ee` |

坐标轴、图例与网格线请读取以下语义变量，切勿写死 `#000` / `#fff`：
- 主文本：`--foreground`（或 `--color-text-primary`）
- 次级刻度文字：`--muted-foreground`（或 `--color-text-secondary`）
- 网格线/分割线：`--border`（或 `--color-border-primary`）
- 提示框背景/文字：`--popover` / `--foreground`

## 3. Chart.js + `themechange` 动态重绘最小范式

宿主切换亮暗主题时，Viewer 会在子 iframe 的 `document` 与 `window` 派发 `themechange` 事件（同时触发 `window.agyViz.onThemeChange(cb)`）。Canvas 图表无法仅靠 CSS 变量实时变色，需在主题变更时读取最新色值并调用 `chart.update('none')`：

```html
<div class="p-4 space-y-3">
  <div class="flex items-center justify-between">
    <h3 class="text-sm font-semibold text-[var(--foreground)]">季度营收与毛利对比</h3>
    <span class="text-xs text-[var(--muted-foreground)]">单位：万元</span>
  </div>
  <div class="relative h-[280px] w-full">
    <canvas id="revChart"></canvas>
  </div>
</div>

<script>
  const cssVar = (name, fallback = '') =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

  function readPalette() {
    return {
      s1: cssVar('--chart-1', '#2563eb'),
      s2: cssVar('--viz-series-2', '#059669'),
      text: cssVar('--foreground', '#0f172a'),
      muted: cssVar('--muted-foreground', '#475569'),
      grid: cssVar('--border', '#cbd5e1'),
    };
  }

  const p = readPalette();
  const chart = new Chart(document.getElementById('revChart'), {
    type: 'bar',
    data: {
      labels: ['Q1', 'Q2', 'Q3', 'Q4'],
      datasets: [
        { label: '营收', data: [120, 158, 182, 215], backgroundColor: p.s1, borderRadius: 6 },
        { label: '毛利', data: [48, 66, 79, 98], backgroundColor: p.s2, borderRadius: 6 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: p.text } },
      },
      scales: {
        x: { ticks: { color: p.muted }, grid: { display: false } },
        y: { ticks: { color: p.muted }, grid: { color: p.grid } },
      },
    },
  });

  function applyChartTheme() {
    const next = readPalette();
    chart.data.datasets[0].backgroundColor = next.s1;
    chart.data.datasets[1].backgroundColor = next.s2;
    chart.options.plugins.legend.labels.color = next.text;
    chart.options.scales.x.ticks.color = next.muted;
    chart.options.scales.y.ticks.color = next.muted;
    chart.options.scales.y.grid.color = next.grid;
    chart.update('none');
  }

  document.addEventListener('themechange', applyChartTheme);
</script>
```

## 4. 白名单 CDN 按需引入高级图表库（ECharts / D3 / Plotly）

仅当 Chart.js 无法满足需求（如桑基图、地理热力图、力导向网络、3D 曲面或专业统计分布）时，才从 Viewer CSP 允许的 **4 个白名单 CDN 域名**按需加载：

- `https://cdn.jsdelivr.net`
- `https://unpkg.com`
- `https://cdnjs.cloudflare.com`
- `https://esm.sh`

> 其他域名会被宿主 CSP 直接拦截。引入外链库时务必锁定主版本号、提供加载失败降级提示，并确保不使用依赖 `eval` / `new Function` 的插件。

### 示例 A：通过 `cdn.jsdelivr.net` 引入 ECharts

```html
<div id="ec" class="w-full h-[360px]"></div>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js"></script>
<script>
  const el = document.getElementById('ec');
  if (!window.echarts) {
    el.textContent = 'ECharts 加载失败（当前可能处于离线环境）。';
  } else {
    const render = () => {
      const dark = document.documentElement.classList.contains('dark');
      const instance = echarts.getInstanceByDom(el);
      if (instance) instance.dispose();
      const chart = echarts.init(el, dark ? 'dark' : null);
      chart.setOption({
        backgroundColor: 'transparent',
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] },
        yAxis: { type: 'value' },
        series: [{ type: 'line', smooth: true, data: [150, 230, 224, 218, 310] }],
      });
    };
    render();
    document.addEventListener('themechange', render);
  }
</script>
```

### 示例 B：通过 `esm.sh` 引入 D3（ES Module）

```html
<svg id="d3-root" viewBox="0 0 640 240" class="w-full h-auto"></svg>
<script type="module">
  import * as d3 from 'https://esm.sh/d3@7.9.0';
  const data = [18, 32, 24, 46, 38];
  const svg = d3.select('#d3-root');
  const x = d3.scaleBand().domain(data.map((_, i) => i)).range([32, 608]).padding(0.25);
  const y = d3.scaleLinear().domain([0, 50]).range([210, 20]);
  svg.selectAll('rect')
    .data(data)
    .join('rect')
    .attr('x', (_, i) => x(i))
    .attr('y', (d) => y(d))
    .attr('width', x.bandwidth())
    .attr('height', (d) => 210 - y(d))
    .attr('rx', 6)
    .attr('fill', 'var(--chart-1)');
</script>
```

### 示例 C：通过 `unpkg.com` / `cdnjs.cloudflare.com` 引入 Plotly

```html
<div id="plot" class="w-full h-[360px]"></div>
<script src="https://cdn.jsdelivr.net/npm/plotly.js-basic-dist-min@2.35.2/plotly-basic.min.js"></script>
<script>
  // 也可使用 https://unpkg.com 或 https://cdnjs.cloudflare.com 同版本镜像
  if (window.Plotly) {
    Plotly.newPlot('plot', [{
      x: [1, 2, 3, 4],
      y: [10, 15, 13, 22],
      type: 'scatter',
      mode: 'lines+markers',
      line: { color: getComputedStyle(document.documentElement).getPropertyValue('--chart-1').trim() },
    }], {
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      margin: { t: 24, r: 16, b: 36, l: 42 },
    }, { responsive: true, displayModeBar: false });
  }
</script>
```
