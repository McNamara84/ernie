<?php

declare(strict_types=1);

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use App\Enums\UserRole;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * @property int $session_revision
 * @property string|null $pending_email
 * @property string|null $email_change_hash
 * @property Carbon|null $email_change_expires_at
 * @property int $id
 * @property string $name
 * @property string $email
 * @property string|null $password
 * @property Carbon|null $password_set_at
 * @property string|null $remember_token
 * @property UserRole $role
 * @property bool $is_active
 * @property string|null $font_size_preference
 * @property array<int, string>|null $curation_accordion_open_items
 * @property int|null $curation_accordion_revision
 * @property array<int, string>|null $assistance_collapsed_assistant_ids
 * @property Carbon|null $email_verified_at
 * @property Carbon|null $deactivated_at
 * @property int|null $deactivated_by
 * @property Carbon|null $last_seen_at
 * @property Carbon $created_at
 * @property Carbon $updated_at
 */
#[Fillable(['name', 'email', 'password', 'password_set_at', 'font_size_preference', 'curation_accordion_open_items', 'curation_accordion_revision', 'assistance_collapsed_assistant_ids', 'role', 'is_active'])]
#[Hidden(['password', 'remember_token', 'session_revision', 'pending_email', 'email_change_hash', 'email_change_expires_at'])]
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable;

    protected $attributes = ['session_revision' => 0];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'session_revision' => 'integer',
            'email_change_expires_at' => 'datetime',
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'password_set_at' => 'datetime',
            'curation_accordion_open_items' => 'array',
            'curation_accordion_revision' => 'integer',
            'assistance_collapsed_assistant_ids' => 'array',
            'role' => UserRole::class,
            'is_active' => 'boolean',
            'deactivated_at' => 'datetime',
            'last_seen_at' => 'datetime',
        ];
    }

    /**
     * Apply a security change and revoke every credential from the previous revision.
     *
     * @param  array<string, mixed>  $changes
     */
    public function revokeSessions(array $changes): int
    {
        return $this->getConnection()->transaction(function () use ($changes): int {
            $account = self::query()->lockForUpdate()->findOrFail($this->id);
            $account->forceFill([
                ...$changes,
                'session_revision' => $account->session_revision + 1,
                'remember_token' => Str::random(60),
                'pending_email' => null,
                'email_change_hash' => null,
                'email_change_expires_at' => null,
            ]);
            if ($account->isDirty(['password', 'email'])) {
                $account->password_set_at ??= now();
            }
            $account->save();

            return $account->session_revision;
        });
    }

    /**
     * Get the resources created by this user.
     *
     * @return HasMany<\App\Models\Resource, static>
     */
    public function createdResources(): HasMany
    {
        /** @var HasMany<\App\Models\Resource, static> $relation */
        $relation = $this->hasMany(Resource::class, 'created_by_user_id');

        return $relation;
    }

    /**
     * Get the resources updated by this user.
     *
     * @return HasMany<\App\Models\Resource, static>
     */
    public function updatedResources(): HasMany
    {
        /** @var HasMany<\App\Models\Resource, static> $relation */
        $relation = $this->hasMany(Resource::class, 'updated_by_user_id');

        return $relation;
    }

    /**
     * Get the user who deactivated this user.
     *
     * @return BelongsTo<User, static>
     */
    public function deactivatedBy(): BelongsTo
    {
        /** @var BelongsTo<User, static> $relation */
        $relation = $this->belongsTo(User::class, 'deactivated_by');

        return $relation;
    }

    /**
     * Get the users deactivated by this user.
     *
     * @return HasMany<User, static>
     */
    public function deactivatedUsers(): HasMany
    {
        /** @var HasMany<User, static> $relation */
        $relation = $this->hasMany(User::class, 'deactivated_by');

        return $relation;
    }

    /**
     * @return HasMany<UserGuidedTourAssignment, static>
     */
    public function guidedTourAssignments(): HasMany
    {
        /** @var HasMany<UserGuidedTourAssignment, static> $relation */
        $relation = $this->hasMany(UserGuidedTourAssignment::class);

        return $relation;
    }

    /**
     * @return HasMany<UserGuidedTourAssignment, static>
     */
    public function assignedGuidedTourAssignments(): HasMany
    {
        /** @var HasMany<UserGuidedTourAssignment, static> $relation */
        $relation = $this->hasMany(UserGuidedTourAssignment::class, 'assigned_by');

        return $relation;
    }

    /**
     * Scope a query to only include active users.
     *
     * @param  Builder<User>  $query
     * @return Builder<User>
     */
    public function scopeActive($query)
    {
        return $query->where('is_active', true);
    }

    /**
     * Scope a query to only include inactive users.
     *
     * @param  Builder<User>  $query
     * @return Builder<User>
     */
    public function scopeInactive($query)
    {
        return $query->where('is_active', false);
    }

    /**
     * Scope a query to filter by role.
     *
     * @param  Builder<User>  $query
     * @return Builder<User>
     */
    public function scopeRole($query, UserRole $role)
    {
        return $query->where('role', $role->value);
    }

    /**
     * Check if user is an admin.
     */
    public function isAdmin(): bool
    {
        return $this->role === UserRole::ADMIN;
    }

    /**
     * Check if user is a group leader.
     */
    public function isGroupLeader(): bool
    {
        return $this->role === UserRole::GROUP_LEADER;
    }

    /**
     * Check if user is a curator.
     */
    public function isCurator(): bool
    {
        return $this->role === UserRole::CURATOR;
    }

    /**
     * Check if user is a beginner.
     */
    public function isBeginner(): bool
    {
        return $this->role === UserRole::BEGINNER;
    }

    /**
     * Check if user can manage other users.
     */
    public function canManageUsers(): bool
    {
        return $this->role->canManageUsers();
    }

    /**
     * Check if user can promote others to group leader.
     */
    public function canPromoteToGroupLeader(): bool
    {
        return $this->role->canPromoteToGroupLeader();
    }

    /**
     * Check if user can register production DOIs.
     */
    public function canRegisterProductionDoi(): bool
    {
        return $this->role->canRegisterProductionDoi();
    }

    /**
     * Check if the user is currently online (active within the configured window).
     */
    public function isOnline(): bool
    {
        /** @var int $windowMinutes */
        $windowMinutes = max(1, (int) config('users.online_window_minutes'));

        return $this->last_seen_at !== null && $this->last_seen_at->diffInMinutes(now()) < $windowMinutes;
    }
}
