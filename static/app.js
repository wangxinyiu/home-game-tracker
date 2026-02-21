const { useState, useEffect, useRef } = React;

// 按时间范围过滤：all / 1m / 3m / 1y
function filterByTimeRange(sessions, timeRange) {
  if (timeRange === "all") return sessions;
  const today = new Date();
  const cutoff = new Date(today);

  if (timeRange === "1m") {
    cutoff.setMonth(cutoff.getMonth() - 1);
  } else if (timeRange === "3m") {
    cutoff.setMonth(cutoff.getMonth() - 3);
  } else if (timeRange === "1y") {
    cutoff.setFullYear(cutoff.getFullYear() - 1);
  }

  return sessions.filter((s) => {
    if (!s.date) return false;
    const d = new Date(s.date);
    if (Number.isNaN(d.getTime())) return false;
    return d >= cutoff;
  });
}

function App() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [players, setPlayers] = useState([]);
  const [newPlayer, setNewPlayer] = useState("");
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    player: "",
    location: "",
    game_type: "",
    buy_in: "",
    cash_out: "",
    hours: "",
    notes: "",
  });
  const [selectedPlayer, setSelectedPlayer] = useState(""); // 当前查看玩家
  const [timeRange, setTimeRange] = useState("all"); // 图表 & 统计时间范围

  const chartCanvasRef = useRef(null);
  const chartInstanceRef = useRef(null);

  async function loadSessions() {
    setLoading(true);
    try {
      const res = await fetch("/api/sessions");
      const data = await res.json();
      setSessions(data);

      const names = Array.from(
        new Set(
          data
            .map((s) => s.player)
            .filter((p) => p && p.trim().length > 0)
        )
      );
      setPlayers(names);
      if (!form.player && names.length > 0) {
        setForm((f) => ({ ...f, player: names[0] }));
      }
      if (!selectedPlayer && names.length > 0) {
        setSelectedPlayer(names[0]);
      }
    } catch (e) {
      console.error("loadSessions error", e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleFormChange(e) {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.player) {
      alert("请选择玩家或先添加玩家");
      return;
    }
    if (!form.buy_in || !form.cash_out) {
      alert("cash-in 和 cash-out 必填");
      return;
    }
    const payload = {
      ...form,
      buy_in: parseFloat(form.buy_in),
      cash_out: parseFloat(form.cash_out),
      hours: form.hours ? parseFloat(form.hours) : 0,
    };
    try {
      await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setForm((f) => ({
        ...f,
        buy_in: "",
        cash_out: "",
        hours: "",
        notes: "",
      }));
      await loadSessions();
    } catch (e) {
      console.error("add session error", e);
    }
  }

  async function handleDelete(id) {
    if (!window.confirm("确认删除这条记录？")) return;
    try {
      await fetch("/api/sessions/" + id, { method: "DELETE" });
      await loadSessions();
    } catch (e) {
      console.error("delete error", e);
    }
  }

  function handleAddPlayer() {
    const name = newPlayer.trim();
    if (!name) return;
    if (!players.includes(name)) {
      setPlayers((ps) => [...ps, name]);
    }
    setForm((f) => ({ ...f, player: name }));
    setSelectedPlayer(name);
    setNewPlayer("");
  }

  // 根据时间范围过滤后的 sessions
  const filteredSessions = filterByTimeRange(sessions, timeRange);

  // 当前选中玩家统计（用过滤后的数据）
  let selectedStats = null;
  if (selectedPlayer) {
    const list = filteredSessions.filter((s) => s.player === selectedPlayer);
    let p = 0;
    let h = 0;
    list.forEach((s) => {
      p += (s.cash_out || 0) - (s.buy_in || 0);
      h += s.hours || 0;
    });
    selectedStats = {
      player: selectedPlayer,
      sessions: list.length,
      profit: p,
      hours: h,
      hourly: h > 0 ? p / h : 0,
    };
  }

  // 明细表：当前时间范围 & 当前玩家
  const tableSessions = selectedPlayer
    ? filteredSessions.filter((s) => s.player === selectedPlayer)
    : filteredSessions;

  // 折线图：所有玩家的累计盈利曲线（用过滤后的 sessions）
  useEffect(() => {
    if (!chartCanvasRef.current) return;
    const ctx = chartCanvasRef.current.getContext("2d");

    const dataForChart = filteredSessions;
    if (!dataForChart.length) {
      if (chartInstanceRef.current) {
        chartInstanceRef.current.destroy();
        chartInstanceRef.current = null;
      }
      return;
    }

    const allDates = Array.from(
      new Set(dataForChart.map((s) => s.date))
    ).sort();

    const sessionsByPlayer = {};
    dataForChart.forEach((s) => {
      const name = s.player || "未填写";
      if (!sessionsByPlayer[name]) sessionsByPlayer[name] = [];
      sessionsByPlayer[name].push(s);
    });

    const datasets = Object.entries(sessionsByPlayer).map(([player, ss]) => {
      ss.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const profitByDate = {};
      ss.forEach((s) => {
        const p = (s.cash_out || 0) - (s.buy_in || 0);
        profitByDate[s.date] = (profitByDate[s.date] || 0) + p;
      });
      let cumulative = 0;
      const data = allDates.map((d) => {
        if (profitByDate[d]) {
          cumulative += profitByDate[d];
        }
        return cumulative;
      });
      return {
        label: player,
        data,
        borderWidth: 2,
        tension: 0.25,
        pointRadius: 3,
      };
    });

    if (chartInstanceRef.current) {
      chartInstanceRef.current.destroy();
    }
    chartInstanceRef.current = new Chart(ctx, {
      type: "line",
      data: {
        labels: allDates,
        datasets,
      },
      options: {
        responsive: true,
        plugins: {
          legend: {
            position: "bottom",
          },
          tooltip: {
            mode: "index",
            intersect: false,
          },
        },
        interaction: {
          mode: "nearest",
          axis: "x",
          intersect: false,
        },
        scales: {
          y: {
            title: { display: true, text: "累计盈利" },
          },
          x: {
            title: { display: true, text: "日期" },
          },
        },
      },
    });
  }, [filteredSessions]);

  const rangeButtons = [
    { id: "all", label: "全部" },
    { id: "1m", label: "最近 1 个月" },
    { id: "3m", label: "最近 3 个月" },
    { id: "1y", label: "最近 1 年" },
  ];

  return (
    <div>
      {/* 当前玩家统计 */}
      <div className="summary" style={{ marginTop: 8 }}>
        {selectedStats ? (
          <>
            <span>
              当前玩家：<strong>{selectedStats.player}</strong>
            </span>
            <span>
              局数：<strong>{selectedStats.sessions}</strong>
            </span>
            <span>
              玩家总盈利：
              <strong
                className={
                  selectedStats.profit >= 0 ? "positive" : "negative"
                }
              >
                {selectedStats.profit.toFixed(2)}
              </strong>
            </span>
            <span>
              玩家总时长：
              <strong>{selectedStats.hours.toFixed(1)} h</strong>
            </span>
            <span>
              玩家平均时薪：
              <strong>{selectedStats.hourly.toFixed(2)}</strong>
            </span>
          </>
        ) : (
          <span>点击下面的玩家 Chip，可以查看该玩家的详细统计</span>
        )}
      </div>

      {/* 玩家管理 */}
      <div className="players">
        <div className="players-title">玩家（最多七八个，随时可以加）：</div>
        <div>
          {players.map((p) => (
            <span
              key={p}
              className={"tag" + (selectedPlayer === p ? " active" : "")}
              onClick={() => {
                setForm((f) => ({ ...f, player: p }));
                setSelectedPlayer(p);
              }}
              style={{ cursor: "pointer" }}
            >
              {p}
            </span>
          ))}
        </div>
        <div className="player-input-row">
          <input
            type="text"
            placeholder="新增玩家名字，例如 Xinyi"
            value={newPlayer}
            onChange={(e) => setNewPlayer(e.target.value)}
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={handleAddPlayer}
          >
            加入玩家
          </button>
        </div>
      </div>

      {/* 折线图 + 时间范围切换 */}
      <div className="card" style={{ marginTop: 16 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0 }}>累计盈利曲线（每条线一个玩家）</h3>
          <div className="range-switcher">
            {rangeButtons.map((r) => (
              <button
                key={r.id}
                type="button"
                className={
                  "range-btn" + (timeRange === r.id ? " active" : "")
                }
                onClick={() => setTimeRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        {filteredSessions.length === 0 ? (
          <div style={{ fontSize: 13, color: "#6b7280" }}>
            当前时间范围内暂无记录。
          </div>
        ) : (
          <canvas ref={chartCanvasRef} height="120"></canvas>
        )}
      </div>

      {/* 记录一局 */}
      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0, marginBottom: 8 }}>记录一局德扑</h3>
        <form onSubmit={handleSubmit}>
          <div>
            <label>日期</label>
            <input
              type="date"
              name="date"
              value={form.date}
              onChange={handleFormChange}
            />
          </div>
          <div>
            <label>玩家</label>
            <select
              name="player"
              value={form.player}
              onChange={handleFormChange}
            >
              <option value="">请选择玩家</option>
              {players.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>地点</label>
            <input
              type="text"
              name="location"
              placeholder="例如：561 / Casino"
              value={form.location}
              onChange={handleFormChange}
            />
          </div>
          <div>
            <label>盲注级别</label>
            <input
              type="text"
              name="game_type"
              placeholder="例如：0.5/0.5"
              value={form.game_type}
              onChange={handleFormChange}
            />
          </div>
          <div>
            <label>cash-in</label>
            <input
              type="number"
              step="0.01"
              name="buy_in"
              value={form.buy_in}
              onChange={handleFormChange}
            />
          </div>
          <div>
            <label>cash-out</label>
            <input
              type="number"
              step="0.01"
              name="cash_out"
              value={form.cash_out}
              onChange={handleFormChange}
            />
          </div>
          <div>
            <label>时长（小时）</label>
            <input
              type="number"
              step="0.1"
              name="hours"
              value={form.hours}
              onChange={handleFormChange}
            />
          </div>
          <div className="full">
            <label>备注</label>
            <textarea
              name="notes"
              rows="2"
              placeholder="牌感、tilt、精彩牌局..."
              value={form.notes}
              onChange={handleFormChange}
            ></textarea>
          </div>
          <div className="full">
            <button type="submit" className="btn-primary">
              保存这局记录
            </button>
          </div>
        </form>
      </div>

      {/* 明细表 */}
      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0, marginBottom: 8 }}>
          {selectedPlayer ? `${selectedPlayer} 的记录` : "所有记录"}
        </h3>
        <table>
          <thead>
            <tr>
              <th>日期</th>
              <th>玩家</th>
              <th>地点</th>
              <th>盲注级别</th>
              <th>cash-in</th>
              <th>cash-out</th>
              <th>盈利</th>
              <th>时长</th>
              <th>备注</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tableSessions.length === 0 && (
              <tr>
                <td colSpan="10">
                  当前时间范围内暂无记录，可以先为{" "}
                  {selectedPlayer || "任意玩家"} 记录第一局 😄
                </td>
              </tr>
            )}
            {tableSessions.map((s) => {
              const profit = (s.cash_out || 0) - (s.buy_in || 0);
              return (
                <tr key={s.id}>
                  <td>{s.date}</td>
                  <td>{s.player}</td>
                  <td>{s.location}</td>
                  <td>{s.game_type}</td>
                  <td>{(s.buy_in || 0).toFixed(2)}</td>
                  <td>{(s.cash_out || 0).toFixed(2)}</td>
                  <td className={profit >= 0 ? "positive" : "negative"}>
                    {profit.toFixed(2)}
                  </td>
                  <td>{(s.hours || 0).toFixed(1)}</td>
                  <td>{s.notes}</td>
                  <td>
                    <button
                      className="btn-danger"
                      onClick={() => handleDelete(s.id)}
                    >
                      删
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div style={{ marginTop: 12, fontSize: 12, color: "#6b7280" }}>
          👀 上面是明细，前面的折线图是【累计盈利】，每条线代表一个玩家。
          顶部的时间范围按钮会同时影响图表、玩家统计和这里的记录。
        </div>
      </div>
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(<App />);
