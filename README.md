# 息差观察：红利指数股债收益差

Python 采集 + GitHub Actions 定时更新 + GitHub Pages 中文静态看板。仓库包含日频监控与 159307 模型信号，回测资料保留在本地。

计算：指数股息率 − 中国10年期国债收益率；收益率单位为%，息差单位为百分点。

## 功能与数据

- 中证红利000922、上证红利000015、沪深300 000300、中证500 000905切换。
- 指数采用中证官网D/P2（计算用股本）；年度分红窗口未获充分确认，不称为已验证TTM。
- 债券唯一来源为中债国债收益率曲线10年点，不混用CFETS或活跃券收益率。
- 交互图、时间范围切换、CSV下载、滚动统计、缺失和过期提示。官方股息率历史较短，样本不足的统计显示NA。
- 同一市场日期两源都有数据才计算息差，缺失不填充。每个版本保留来源、实际采集和可用时间。

数据口径、已验证范围和局限见[数据说明](docs/DATA_SOURCES.md)。

## 首次部署

按[中文GitHub部署教程](docs/GITHUB_DEPLOYMENT.md)操作：上传到main → Pages来源选GitHub Actions → 设置仓库变量ENABLE_PAGES=true → 手动运行Daily data and Pages并勾选bootstrap。

运行监控工作流时，推送、手动和定时触发都会核对最近一个已收盘交易日。任务延迟至次日上午或周末也可以补采。

## 每日更新

### 159307 信号

工作流在采集完成后运行 `python -m monitor.signals`。用韭圈儿沪深300（000300.SH）原始 xilv 股息率减同日中债国债收益率曲线 10 年点，单位为百分点。xilv 的分红窗口未核实，独立于看板的官方 D/P2。2026-12-10 起始模型满仓。空仓时息差严格大于 1.5 转为满仓，满仓时严格小于 1.0 转为空仓，其余维持。目标仓位用于下一交易日开盘观察。

读取 [GitHub 最新结果](data/signals/159307.json) 或 [Pages 镜像](https://dzh19pku-lgtm.github.io/dividend-bond-monitor/data/159307-signal.json)。历史按年保存在 `data/signals/159307-YYYY.jsonl`。当晚首次确认后冻结，重复执行沿用原记录。确认时间是实际计算时间，源发布时间未知。

- 仅 `state=confirmed` 且 `record` 日期匹配、含 BUY 或 SELL 和有效 event_id 时提醒。HOLD 为已计算且仓位不变。盘后按 trade_date 匹配，开盘后按 next_trade_date 匹配，每个阶段按 event_id 去重。
- 缺数据、日期不匹配、股息率较前一交易日绝对变化超过 0.5 个百分点或日历不可用时为 pending。检查 error 和 Actions 日志，数据补齐后当晚可手动重跑。last_record 只供查阅。
- 跨日补采标为 backfill，保留当时的模型仓位，不补发交易提醒。缺失交易日不插值。仓库中只有模型状态，不涉及交易账户。

### 调度与部署

北京时间19:05、20:10、21:10，对应UTC cron为`5 11 * * 1-5`、`10 12 * * 1-5`、`10 13 * * 1-5`。程序再次筛选已核验A股交易日与收盘时间。GitHub调度可能延迟。

工作日北京时间 08:14（UTC `14 0 * * 1-5`）额外执行盘前检查。按交易日历确定前一交易日，已有完整息差、当日 08:05 后已检查过该交易日、休市或实际运行已过盘前窗口时跳过采集。盘前窗口截至 09:20，不追溯生成交易信号。

可选外部定时器通过 Git 更新 `data/collection-request.json`，只写 trade_date 和 slot，利用 main 的 push 事件启动现有采集。请求字段不指定历史计算日期。读数与提醒服务仅需读取公开文件，不负责启动采集。

采集失败保留历史；重复运行不新增重复记录。采集、自动提交、构建和Pages部署在同一工作流完成，不依赖机器人提交触发另一次工作流。降级状态也尽量发布，最后health任务标红。日志见Actions和`data/status.json`。

## 本地运行

使用自己确认的Python 3.10+环境；CI固定Python 3.12。先在选定环境安装`requirements.txt`，无需付费API或手填Token。以下`python`代表已选定的解释器。

```text
python -m monitor build
python -m http.server 8765 --bind 127.0.0.1 --directory site
```

打开 http://127.0.0.1:8765 ，不要直接双击HTML。

```text
python -m monitor update
python -m monitor update --bootstrap
python -m unittest discover -s tests -v
node --check site/app.mjs
node --test tests/frontend.test.mjs
```

`update` 数据齐备返回 0，最近窗口内缺日、源过期、失败或待审核时返回 2。`--bootstrap` 保留用于兼容旧命令。交易所日历决定目标日期。

博时中证红利低波动100 ETF（159307）的开高低收采用腾讯行情 sz159307 未复权 day，单位为元/份。下载 `data/159307.csv` 可取得独立日线和采集时间。各指数 CSV 另附同日 ETF 收盘价。看板以双纵轴绘制实际日值，左轴为股债息差（百分点），右轴为 ETF 未复权收盘价（元/份），展示水平 Pearson 相关系数，以及息差日差分与收盘价日涨跌幅的相关系数。后者只使用相邻且完整的交易日，价格回报含除息影响。

## 维护约定

中证红利对比图提供[上市以来的研究快照](https://dzh19pku-lgtm.github.io/dividend-bond-monitor/?view=listing#etf-comparison)入口（在网站中选择“上市以来”）。也可切换到[沪深300息差](https://dzh19pku-lgtm.github.io/dividend-bond-monitor/?view=listing&index=000300#etf-comparison)。两图分别用对应指数的韭圈儿股息率与中债 10 年期国债收益率计算息差，采用原回测的跳变日掩码。页面列出快照日期及两种相关系数的样本数，日频官方 D/P2 仍由原工作流维护。

`data/observations/<series>/<year>.jsonl`是按年保存的正式版本；`site/data/`是构建产物，不重复提交。首次打包附带已有官方历史，部署不需要重新下载全部债券长历史。`RELEASE_MANIFEST.json`记录首次发布包文件清单，后续每日更新以Git提交为准。

交易日历使用上交所年度休市表，11–12月自动尝试核验下一年；格式不匹配、未知年份、冲突均提示错误，不猜测节假日。可手动执行`python -m monitor refresh-calendar`。

下载CSV是当前修订快照，不是过去某时点已经知道的数据。源实际发布时间未知时为空；回补不会改写为历史已知。历史时点导出可用`python -m monitor build --as-of '2026-11-17T09:00:00+08:00' --output artifacts/asof`。

异常跳变进入隔离表，应核对原始来源后才使用`accept-quarantine`命令接纳，不能为消除页面提示直接填值。
