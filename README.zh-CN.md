# Riftbound Engine

[English](README.md) · 简体中文

## 项目概览

Riftbound Engine 是一款独立、非官方（unofficial）的无界面（headless）TypeScript 规则引擎，面向 Riftbound 集换式卡牌游戏。它模拟双人对决从开局到获胜或认输的过程。接入应用提供双方牌组、卡牌元数据和带种子的随机数生成器，再通过引擎的行动接口推进对局。

本源码版本为 `0.1.0`，对应规则版本 `core-20261009`。

## 主要特性

- 支持带种子的开局、洗牌及规则所需的随机操作。
- 提供合法行动列表、行动校验、状态转换和按玩家过滤的观察视图。
- 模拟回合阶段、资源支付、战场战斗、触发式能力及连锁结算。
- 按规则实体 ID 管理卡牌定义，通过带版本的执行配置支持可复现的对局。

## 架构

```mermaid
flowchart TD
  A[接入应用] --> B[createGame]
  C[牌组、CardLookup 和带种子的随机数生成器] --> B
  B --> D[GameState]
  D --> E[getLegalActions 和 getObservation]
  E --> A
  A --> F[applyAction]
  D --> F
  F --> G[时序、战斗与卡牌效果]
  G --> D
  F --> H[行动结果与事件]
```

详见[架构说明](docs/architecture.md)和 [API 参考（英文）](docs/api.md)。

## 安装

使用 Node.js 22.x（至少 22.18）或 24.x。在项目根目录安装依赖，并构建本地工作区包 `@riftbound/core`。

```sh
npm ci
npm run build
```

## 快速开始

在构建完成后，运行完整的 [TypeScript 示例](examples/quickstart.ts)。

```sh
node examples/quickstart.ts
```

以下片段使用完整示例中的 `setup`、`cards` 和 `lookupFrom`。`setup` 为双方各配置一套 40 张主牌的奥恩牌组，并启用双人对决的严格准入模式。`lookupFrom` 根据 `cards` 中的卡牌元数据构建 `CardLookup`。

```ts
import { createGame, getLegalActions, applyAction, mulberry32, stateHash } from "@riftbound/core";

const rng = mulberry32(setup.seed);
let state = createGame({ ...setup, cardLookup: lookupFrom(cards) }, rng);

for (let seat = 0; seat < 2; seat++) {
  const action = getLegalActions(state, state.priorityHolderId)
    .find(candidate => candidate.type === "mulligan" && candidate.cardInstanceIds.length === 0);
  if (!action) throw new Error("Expected a legal keep-hand action");
  const result = applyAction(state, action, rng);
  if (result.error || result.cancelled) throw new Error(result.error ?? result.cancellationReason);
  state = result.state;
}

console.log(stateHash(state));
```

完整示例输出双方保留起手牌后的回合和阶段，并将行动记录序列化为 JSON。它重新读取记录并回放这两次行动，逐步校验状态哈希。传入 `--json` 可将已验证的回放记录写到标准输出。

## 核心概念

`DeckDefinition` 使用规则实体 ID。每张卡牌实例另有独立的实例 ID，并处于特定区域。`CardLookup` 在开局时提供卡牌类型、领域和数值等元数据。所选英雄计入 40 张主牌，且在英雄区开局。详见[核心概念](docs/core-concepts.md)。

## 卡牌效果系统

卡牌定义描述费用、选取目标、静态规则及效果处理逻辑。包入口负责注册内置定义，`getCardDefinition` 可查询单个定义，`registryView` 可按四类注册范围枚举定义。详见[卡牌效果](docs/card-effects.md)。

## 游戏状态与合法行动

使用 `getLegalActions(state, playerId)` 为行动玩家构建行动列表。通过 `applyAction(state, action, rng)` 提交行动，检查结果并保留返回的状态。完整状态包含隐蔽信息，对玩家展示时请使用 `getObservation`。详见[合法行动](docs/legal-actions.md)。

## 战斗与连锁结算

对峙过程包含焦点与优先权的流转，也包括在争夺中的战场发生的战斗。连锁上的法术与能力会在玩家依法让过优先权并完成必要选择后推进结算。详见[战斗与连锁](docs/combat-and-chain.md)。

## 确定性回放

使用相同输入和随机种子重新创建对局，再按记录顺序执行行动。快速开始示例自定义了 JSON 回放结构，并在开局和每次行动后校验 `stateHash`。详见[确定性回放](docs/deterministic-replay.md)。

## 测试与验证

运行 `npm test` 即可执行独立的核心测试套件。[测试说明](docs/testing.md)列出本版本执行的检查及验证范围。

## 卡牌覆盖范围

构建后的引擎共注册 1,110 个定义，分属全局、RAD、战场和符文注册表。[卡牌覆盖范围](docs/card-coverage.md)提供分类统计，并说明规则实体与印刷版本各自的计数口径。

## 已知限制

目前仅模拟双人对决。多人玩法规则，以及一张卡面文字存在歧义的提莫签名版本，暂缓支持。接入应用通过 `CardLookup` 提供所需元数据。详见[已知限制](docs/known-limitations.md)。

## 参与贡献

开发和测试流程见[贡献指南](CONTRIBUTING.md)，漏洞报告方式见[安全说明](SECURITY.md)。

## 许可证

仅引擎的原创代码采用 [MIT 许可证](LICENSE)。Riftbound 名称、卡牌文本及相关知识产权仍归 Riot Games 所有，不在本项目的授权范围内。

## 免责声明

Riftbound Engine 与 Riot Games 无隶属关系，也未获其认可或背书。
