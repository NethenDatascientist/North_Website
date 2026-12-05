module.exports = async (req, res) => {
  const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxXFNVK7F_m429Qamo9d2LK_7fQtok44pP6mrphWPwIfOR0UGgx30I-0XFOnk0wVYBV/exec";

  try {
    const response = await fetch(`${APPS_SCRIPT_URL}?t=${Date.now()}`, {
      method: "GET",
      redirect: "follow"
    });
    const text = await response.text();

    if (!response.ok) {
      return res.status(502).json({ ok: false, status: response.status });
    }

    res.setHeader("Content-Type", "application/json");
    return res.status(200).send(text);
  } catch (err) {
    return res.status(500).json({ ok: false, message: err.message });
  }
};
