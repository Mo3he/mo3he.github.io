const DATA_TYPES = ['cpu','memory','network','temperature','uptime','storage','thermometry','spot_temperature','air_quality','people_counter'];

document.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    document.getElementById('saveBtn').addEventListener('click', saveSettings);
    document.getElementById('testBtn').addEventListener('click', testConnection);
    loadStatus();
    setInterval(loadStatus, 10000);
});

function setState(cls, text) {
    document.getElementById('app-state').className = 'state ' + cls;
    document.getElementById('app-state-text').textContent = text;
}

function loadStatus() {
    fetch('status')
        .then(r => r.json())
        .then(s => {
            const db = s.influxdb || {};
            const el = document.getElementById('writeStatus');
            const problem = (s.collector || {}).lastProblem;
            let text = {
                disabled: 'Collection is off.',
                waiting: 'Waiting for the first write…',
                ok: `Writing. Last write ${new Date(db.lastWrite).toLocaleString()}, ${db.pointsWritten} points since start.`,
                error: `Write failed: ${db.lastError}`,
            }[db.state] || '';
            if (problem && db.state !== 'disabled') text += ` Data source problem: ${problem}`;
            el.textContent = text;
            el.className = 'notice' + (db.state === 'error' || problem ? ' bad' : '');
            el.hidden = !text;
            const [cls, label] = {
                disabled: ['', 'Off'],
                waiting: ['connecting', 'Waiting'],
                ok: ['connected', 'Writing'],
                error: ['disconnected', 'Write failed'],
            }[db.state] || ['connecting', 'Checking...'];
            setState(cls, label);
        })
        .catch(() => setState('disconnected', 'No answer'));
}

function loadSettings() {
    fetch('settings')
        .then(r => r.json())
        .then(data => {
            const db = data.influxdb || {};
            document.getElementById('influxdbUrl').value    = db.url    || '';
            document.getElementById('influxdbOrg').value    = db.org    || '';
            document.getElementById('influxdbBucket').value = db.bucket || '';
            showToken(db.tokenIsSet, db.url);
            document.getElementById('influxdbEnabled').checked = !!db.enabled;

            const dc = data.dataCollection || {};
            document.getElementById('pollInterval').value = dc.pollIntervalSeconds || 30;

            const types = dc.selectedDataTypes || {};
            DATA_TYPES.forEach(t => {
                const el = document.querySelector(`input[name="${t}"]`);
                if (el) el.checked = !!types[t];
            });
        })
        .catch(() => showToast('Failed to load settings', 'error'));
}

let savedUrl = '', tokenSaved = false;

// The camera never sends the token back, only whether one is saved.
function showToken(isSet, url) {
    const el = document.getElementById('influxdbToken');
    savedUrl = url || '';
    tokenSaved = !!isSet;
    el.value = '';
    el.placeholder = isSet ? 'Saved (leave blank to keep)' : 'your-api-token';
}

function tokenProblem() {
    return tokenSaved && !document.getElementById('influxdbToken').value.trim() &&
        document.getElementById('influxdbUrl').value.trim() !== savedUrl ? 'A new URL needs the API token again' : '';
}

function saveSettings() {
    if (tokenProblem()) { showToast(tokenProblem(), 'error'); return; }
    const types = {};
    DATA_TYPES.forEach(t => {
        const el = document.querySelector(`input[name="${t}"]`);
        types[t] = el ? el.checked : false;
    });

    const settings = {
        influxdb: {
            url:     document.getElementById('influxdbUrl').value.trim(),
            org:     document.getElementById('influxdbOrg').value.trim(),
            bucket:  document.getElementById('influxdbBucket').value.trim(),
            token:   document.getElementById('influxdbToken').value.trim(),
            enabled: document.getElementById('influxdbEnabled').checked
        },
        dataCollection: {
            pollIntervalSeconds: parseInt(document.getElementById('pollInterval').value) || 30,
            selectedDataTypes: types
        },
        measurement: { name: 'device_metrics' }
    };

    fetch('settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
    })
    .then(r => {
        if (r.ok) { showToast('Settings saved', 'success'); loadSettings(); setTimeout(loadStatus, 1000); }
        else showToast('Failed to save settings', 'error');
    })
    .catch(() => showToast('Failed to save settings', 'error'));
}

function testConnection() {
    if (tokenProblem()) { showToast(tokenProblem(), 'error'); return; }
    showToast('Testing connection…', 'info');
    fetch('test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            url:    document.getElementById('influxdbUrl').value.trim(),
            org:    document.getElementById('influxdbOrg').value.trim(),
            bucket: document.getElementById('influxdbBucket').value.trim(),
            token:  document.getElementById('influxdbToken').value.trim()
        })
    })
        .then(r => r.ok
            ? showToast('Connected successfully', 'success')
            : r.text().then(t => showToast('Failed: ' + t, 'error')))
        .catch(() => showToast('Connection error', 'error'));
}

function showToast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'msg ' + ({ success: 'ok', error: 'err' }[type] || '');
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.textContent = ''; }, 4000);
}
