import React, { useState, useEffect, useCallback } from 'react';

const GOOGLE_CLIENT_ID = '234759309684-5gt5sooqql3apoole69i0jk4vk56ba80.apps.googleusercontent.com';

export default function App() {
  const [admin, setAdmin] = useState(null);
  const [idToken, setIdToken] = useState(null);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [modalEmail, setModalEmail] = useState('');
  const [modalExpiry, setModalExpiry] = useState('');
  const [modalTrial, setModalTrial] = useState(false);

  // Initialize Google Sign-In
  useEffect(() => {
    if (!window.google) {
      const interval = setInterval(() => {
        if (window.google) {
          clearInterval(interval);
          initGoogle();
        }
      }, 200);
      return () => clearInterval(interval);
    } else {
      initGoogle();
    }
  }, []);

  function initGoogle() {
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: handleGoogleLogin,
    });
    window.google.accounts.id.renderButton(
      document.getElementById('google-btn'),
      { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill' }
    );
  }

  async function handleGoogleLogin(response) {
    setError('');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: response.credential }),
      });
      const data = await res.json();
      if (res.ok && data.admin) {
        setAdmin(data);
        setIdToken(response.credential);
      } else {
        setError(data.error || 'Access denied. You are not an admin.');
      }
    } catch (err) {
      setError('Login failed. Please try again.');
    }
  }

  // Fetch users
  const fetchUsers = useCallback(async () => {
    if (!idToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/admin/users', {
        headers: { 'x-admin-token': idToken },
      });
      const data = await res.json();
      if (res.ok) {
        setUsers(data.users || []);
      } else {
        setError(data.error || 'Failed to load users');
      }
    } catch (err) {
      setError('Failed to load users');
    }
    setLoading(false);
  }, [idToken]);

  useEffect(() => {
    if (idToken) fetchUsers();
  }, [idToken, fetchUsers]);

  // Open modal
  function openAddModal() {
    setModalEmail('');
    setModalExpiry('');
    setModalTrial(false);
    setShowModal(true);
  }

  // Add user from modal
  async function handleAddUser(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!modalEmail.trim() || !modalExpiry) return;

    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': idToken,
        },
        body: JSON.stringify({
          email: modalEmail.trim(),
          expires_at: modalExpiry,
          is_trial: modalTrial,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSuccess(`✓ User "${data.email}" added${modalTrial ? ' (trial)' : ''}`);
        setShowModal(false);
        fetchUsers();
      } else {
        setError(data.error || 'Failed to add user');
      }
    } catch (err) {
      setError('Failed to add user');
    }
  }

  // Remove user
  async function handleRemoveUser(id, email) {
    if (!confirm(`Remove "${email}" from verified users?`)) return;
    setError('');
    setSuccess('');
    try {
      const res = await fetch(`/api/admin/users?id=${id}`, {
        method: 'DELETE',
        headers: { 'x-admin-token': idToken },
      });
      if (res.ok) {
        setSuccess(`User "${email}" removed`);
        fetchUsers();
      } else {
        const data = await res.json();
        setError(data.error || 'Failed to remove user');
      }
    } catch (err) {
      setError('Failed to remove user');
    }
  }

  // Logout
  function handleLogout() {
    setAdmin(null);
    setIdToken(null);
    setUsers([]);
    setError('');
    setSuccess('');
    window.google?.accounts.id.disableAutoSelect();
  }

  // Check if expired
  function isExpired(expiresAt) {
    if (!expiresAt) return false;
    return new Date(expiresAt) < new Date();
  }

  // --- Login Screen ---
  if (!admin) {
    return (
      <div className="container login-screen">
        <div className="card login-card">
          <div className="logo">🎬</div>
          <h1>TT HD Uploader</h1>
          <p className="subtitle">Admin License Manager</p>
          <div id="google-btn" className="google-btn-wrapper"></div>
          {error && <div className="alert alert-error">{error}</div>}
        </div>
      </div>
    );
  }

  // --- Admin Dashboard ---
  return (
    <div className="container dashboard">
      <header className="header">
        <div className="header-left">
          <span className="logo-sm">🎬</span>
          <h1>License Manager</h1>
        </div>
        <div className="header-right">
          <span className="admin-name">{admin.name || admin.email}</span>
          <button className="btn btn-outline" onClick={handleLogout}>Logout</button>
        </div>
      </header>

      {/* Messages */}
      {error && <div className="alert alert-error">{error}</div>}
      {success && <div className="alert alert-success">{success}</div>}

      {/* Users List */}
      <div className="card">
        <div className="card-header">
          <h2>Verified Users ({users.length})</h2>
          <div className="card-header-actions">
            <button className="btn btn-primary" onClick={openAddModal}>+ Add User</button>
            <button className="btn btn-outline btn-sm" onClick={fetchUsers} disabled={loading}>
              {loading ? 'Loading...' : 'Refresh'}
            </button>
          </div>
        </div>

        {users.length === 0 ? (
          <p className="empty-state">No verified users yet. Click "Add User" to get started.</p>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Type</th>
                  <th>Expires</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td className="email-cell">{user.email}</td>
                    <td>
                      <span className={`badge ${user.is_trial ? 'badge-trial' : 'badge-full'}`}>
                        {user.is_trial ? 'Trial' : 'Full'}
                      </span>
                    </td>
                    <td>{user.expires_at || '—'}</td>
                    <td>
                      <span className={`badge ${isExpired(user.expires_at) ? 'badge-expired' : 'badge-active'}`}>
                        {isExpired(user.expires_at) ? 'Expired' : 'Active'}
                      </span>
                    </td>
                    <td>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => handleRemoveUser(user.id, user.email)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Add New User</h2>
              <button className="modal-close" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <form onSubmit={handleAddUser} className="modal-body">
              <div className="form-group">
                <label>Email Address</label>
                <input
                  type="email"
                  placeholder="user@example.com"
                  value={modalEmail}
                  onChange={(e) => setModalEmail(e.target.value)}
                  required
                  className="input"
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label>Expiration Date</label>
                <input
                  type="date"
                  value={modalExpiry}
                  onChange={(e) => setModalExpiry(e.target.value)}
                  required
                  className="input"
                  min={new Date().toISOString().split('T')[0]}
                />
              </div>
              <div className="form-group toggle-group">
                <label>Trial License</label>
                <div className="toggle-wrapper">
                  <button
                    type="button"
                    className={`toggle ${modalTrial ? 'toggle-on' : ''}`}
                    onClick={() => setModalTrial(!modalTrial)}
                  >
                    <span className="toggle-knob"></span>
                  </button>
                  <span className="toggle-label">{modalTrial ? 'Yes' : 'No'}</span>
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-outline" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Add & Verify</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
