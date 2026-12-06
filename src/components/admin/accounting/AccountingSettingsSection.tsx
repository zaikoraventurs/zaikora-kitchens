import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, UserCheck, UserX } from 'lucide-react';
import {
  deactivateAccountingTeamMember,
  fetchAccountingTeam,
  saveAccountingSettings,
  saveAccountingTeamMember,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import { INDIAN_STATE_CODES, isValidGstin, normalizeGstin } from '../../../lib/accountingEngine';
import type {
  AccountingSettingsRecord,
  AccountingTeamMember,
  AdminRole,
  GstClassification,
  GstRegistrationStatus,
  PrepCalculationMethod,
} from '../../../types';

interface AccountingSettingsSectionProps {
  settings: AccountingSettingsRecord;
  role: AdminRole;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function AccountingSettingsSection({
  settings,
  role,
  isReadOnly,
  getHeaders,
  onRefresh,
  onNotice,
  onError,
}: AccountingSettingsSectionProps) {
  const reportError = onError ?? onNotice;
  const [form, setForm] = useState<AccountingSettingsRecord>(settings);
  const [saving, setSaving] = useState(false);

  // Team management (operational admin only)
  const isOperationalAdmin = role === 'super_admin' || role === 'admin' || role === 'manager';
  const [team, setTeam] = useState<AccountingTeamMember[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'accounting_staff' | 'ca_reviewer' | 'manager'>('ca_reviewer');
  const [teamMsg, setTeamMsg] = useState('');

  // Custom expense category & inventory unit inputs
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryRate, setNewCategoryRate] = useState(18);
  const [newUnit, setNewUnit] = useState('');

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadTeam = async () => {
    if (!isOperationalAdmin) return;
    try {
      const res = await fetchAccountingTeam(getHeaders);
      setTeam(res.members || []);
    } catch {
      // Non-blocking team fetch
    }
  };

  useEffect(() => {
    loadTeam();
  }, [isOperationalAdmin]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveAccountingSettings(getHeaders, form);
      await onRefresh();
      onNotice('Accounting & GST configuration saved cleanly.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save accounting settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTeamUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamMsg('');
    try {
      await saveAccountingTeamMember(getHeaders, {
        name: newUserName,
        email: newUserEmail,
        password: newUserPassword,
        role: newUserRole,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      await loadTeam();
      onNotice('Accounting / CA Reviewer user account saved.');
    } catch (err) {
      setTeamMsg(err instanceof Error ? err.message : 'Unable to create team account.');
    }
  };

  const handleDeactivateMember = async (memberId: string) => {
    try {
      await deactivateAccountingTeamMember(getHeaders, memberId);
      await loadTeam();
      onNotice('Team user deactivated.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to deactivate team user.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-zinc-900">Accounting, GST &amp; Access Settings</h2>
        <p className="text-xs text-zinc-500">
          Manage legal business particulars, GST rates, expense categories, units, multi-item preparation time logic, and scoped Accounting / CA accounts.
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Business Legal / Trade Name</label>
            <input
              type="text"
              disabled={isReadOnly}
              value={form.businessName}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Proprietor</label>
            <input
              type="text"
              disabled={isReadOnly}
              value={form.proprietorName}
              onChange={(e) => setForm({ ...form, proprietorName: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">FSSAI License Number</label>
            <input
              type="text"
              disabled={isReadOnly}
              value={form.fssaiNumber}
              onChange={(e) => setForm({ ...form, fssaiNumber: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-zinc-700 mb-1">Business Registered Address</label>
            <input
              type="text"
              disabled={isReadOnly}
              value={form.businessAddress}
              onChange={(e) => setForm({ ...form, businessAddress: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Home State &amp; Code</label>
            <select
              disabled={isReadOnly}
              value={form.stateCode}
              onChange={(e) => {
                const st = INDIAN_STATE_CODES.find((s) => s.code === e.target.value);
                setForm({
                  ...form,
                  stateCode: e.target.value,
                  stateName: st?.name || 'Karnataka',
                });
              }}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              {INDIAN_STATE_CODES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} - {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Business GSTIN (Optional)</label>
            <input
              type="text"
              maxLength={15}
              disabled={isReadOnly}
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: normalizeGstin(e.target.value) })}
              placeholder="29XXXXXXXXXXXXX"
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono uppercase"
            />
            {form.gstin && !isValidGstin(form.gstin) && (
              <p className="text-[11px] text-amber-700 mt-0.5">Verify 15-character GSTIN format.</p>
            )}
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">GST Registration Status</label>
            <select
              disabled={isReadOnly}
              value={form.gstRegistrationStatus}
              onChange={(e) =>
                setForm({
                  ...form,
                  gstRegistrationStatus: e.target.value as GstRegistrationStatus,
                })
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="registered">Regular GST Registered</option>
              <option value="composition">Composition Scheme</option>
              <option value="unregistered">Unregistered / Non-GST</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Sales Pricing GST Classification</label>
            <select
              disabled={isReadOnly}
              value={form.defaultSalesGstClassification}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultSalesGstClassification: e.target.value as GstClassification,
                })
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="taxable">Taxable</option>
              <option value="exempt">Exempt</option>
              <option value="nil_rated">Nil Rated</option>
              <option value="non_gst">Non-GST</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Food / Cake GST Rates (%)</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.5"
                disabled={isReadOnly}
                value={form.defaultFoodGstRate}
                onChange={(e) => setForm({ ...form, defaultFoodGstRate: Number(e.target.value) || 0 })}
                className="px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                title="Default Food GST %"
              />
              <input
                type="number"
                step="0.5"
                disabled={isReadOnly}
                value={form.defaultCakeGstRate}
                onChange={(e) => setForm({ ...form, defaultCakeGstRate: Number(e.target.value) || 0 })}
                className="px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                title="Default Cake GST %"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Invoice &amp; Credit Note Prefixes</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                disabled={isReadOnly}
                value={form.invoicePrefix}
                onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                className="px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
              <input
                type="text"
                disabled={isReadOnly}
                value={form.creditNotePrefix}
                onChange={(e) => setForm({ ...form, creditNotePrefix: e.target.value })}
                className="px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-zinc-700 mb-1">Multi-Item Prep Time Formula</label>
            <div className="flex gap-2">
              <select
                disabled={isReadOnly}
                value={form.prepCalculationMethod}
                onChange={(e) =>
                  setForm({
                    ...form,
                    prepCalculationMethod: e.target.value as PrepCalculationMethod,
                  })
                }
                className="flex-1 px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                <option value="max">Maximum Item Time (Default)</option>
                <option value="sum">Sum Item Prep Times</option>
                <option value="max_plus_buffer">Max + Buffer Mins</option>
              </select>
              {form.prepCalculationMethod === 'max_plus_buffer' && (
                <input
                  type="number"
                  min={0}
                  max={240}
                  disabled={isReadOnly}
                  value={form.prepBufferMinutes}
                  onChange={(e) => setForm({ ...form, prepBufferMinutes: Number(e.target.value) || 0 })}
                  className="w-20 px-2 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              )}
            </div>
          </div>
          <div className="sm:col-span-3 flex items-center gap-2">
            <input
              type="checkbox"
              disabled={isReadOnly}
              checked={form.pricesIncludeGst}
              onChange={(e) => setForm({ ...form, pricesIncludeGst: e.target.checked })}
            />
            <span className="font-medium text-zinc-700">
              Menu prices are GST-inclusive (back-calculate taxable value &amp; GST on online orders)
            </span>
          </div>
        </div>

        {/* Custom Expense Categories & Inventory Units */}
        {!isReadOnly && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-zinc-200 text-xs">
            <div className="space-y-2">
              <p className="font-bold text-zinc-800">Expense Categories ({form.expenseCategories.length})</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New custom category name..."
                  className="flex-1 px-3 py-1.5 border border-zinc-300 rounded-lg"
                />
                <input
                  type="number"
                  value={newCategoryRate}
                  onChange={(e) => setNewCategoryRate(Number(e.target.value) || 0)}
                  className="w-20 px-2 py-1.5 border border-zinc-300 rounded-lg font-mono"
                  title="Default GST %"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = newCategoryName.trim();
                    if (!clean) return;
                    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_');
                    if (form.expenseCategories.some((c) => c.id === id)) return;
                    setForm({
                      ...form,
                      expenseCategories: [
                        ...form.expenseCategories,
                        {
                          id,
                          name: clean,
                          defaultGstRate: newCategoryRate,
                          itcEligibleDefault: newCategoryRate > 0,
                          active: true,
                          isSystem: false,
                        },
                      ],
                    });
                    setNewCategoryName('');
                  }}
                  className="px-3 py-1.5 bg-zinc-900 text-white rounded-lg font-semibold"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {form.expenseCategories.map((c) => (
                  <span key={c.id} className="px-2 py-1 rounded bg-zinc-100 border border-zinc-200 text-[11px]">
                    {c.name} ({c.defaultGstRate}%)
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="font-bold text-zinc-800">Inventory Units ({form.inventoryUnits.length})</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  placeholder="Add unit (e.g., tray, dozen, tin)..."
                  className="flex-1 px-3 py-1.5 border border-zinc-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = newUnit.trim();
                    if (!clean || form.inventoryUnits.includes(clean)) return;
                    setForm({ ...form, inventoryUnits: [...form.inventoryUnits, clean] });
                    setNewUnit('');
                  }}
                  className="px-3 py-1.5 bg-zinc-900 text-white rounded-lg font-semibold"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {form.inventoryUnits.map((u) => (
                  <span key={u} className="px-2 py-1 rounded bg-zinc-100 border border-zinc-200 font-mono text-[11px]">
                    {u}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {!isReadOnly && (
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E88D14] text-black text-xs font-bold rounded-lg hover:bg-[#f39c25] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Accounting Settings'}</span>
            </button>
          </div>
        )}
      </form>

      {/* Scoped Accounting Staff & CA Reviewer Credentials (Operational Admins Only) */}
      {isOperationalAdmin && (
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">
              Accounting Staff &amp; Chartered Accountant (CA) Portal Accounts
            </h3>
            <p className="text-xs text-zinc-500">
              Create dedicated credentials for your CA Reviewer (strict read-only financial access + clarifications + signed CA report uploads; blocked from customer PII, menus, and Open/Close controls) or Accounting Staff.
            </p>
          </div>

          {teamMsg && <p className="text-xs text-red-700 font-medium">{teamMsg}</p>}

          <form onSubmit={handleCreateTeamUser} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
            <input
              type="text"
              required
              placeholder="Full Name *"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              className="px-3 py-2 border border-zinc-300 rounded-lg"
            />
            <input
              type="email"
              required
              placeholder="Login Email *"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              className="px-3 py-2 border border-zinc-300 rounded-lg"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Password (min 8 chars) *"
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              className="px-3 py-2 border border-zinc-300 rounded-lg"
            />
            <select
              value={newUserRole}
              onChange={(e) =>
                setNewUserRole(e.target.value as 'accounting_staff' | 'ca_reviewer' | 'manager')
              }
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="ca_reviewer">CA Reviewer (Scoped Read-Only + CA Portal)</option>
              <option value="accounting_staff">Accounting Staff (Bills &amp; Expenses)</option>
              <option value="manager">Store &amp; Accounts Manager</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white font-semibold rounded-lg hover:bg-zinc-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save User</span>
            </button>
          </form>

          <div className="divide-y divide-zinc-100 text-xs">
            {team.length === 0 ? (
              <p className="text-zinc-500 py-2">No additional Accounting or CA users created yet.</p>
            ) : (
              team.map((m) => (
                <div key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {m.active ? (
                      <UserCheck className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <UserX className="w-4 h-4 text-zinc-400" />
                    )}
                    <div>
                      <p className="font-semibold text-zinc-900">
                        {m.name} <span className="font-mono text-zinc-500">({m.email})</span>
                      </p>
                      <p className="text-[11px] uppercase font-bold text-amber-800">
                        {m.role.replace('_', ' ')} · {m.active ? 'ACTIVE' : 'INACTIVE'}
                      </p>
                    </div>
                  </div>
                  {m.active && (
                    <button
                      type="button"
                      onClick={() => handleDeactivateMember(m.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-300 text-red-700 rounded text-[11px] font-semibold hover:bg-red-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Deactivate</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
