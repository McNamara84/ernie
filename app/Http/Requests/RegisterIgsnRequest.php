<?php

declare(strict_types=1);

namespace App\Http\Requests;

use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Http\FormRequest;

class RegisterIgsnRequest extends FormRequest
{
    public const UNAUTHORIZED_MESSAGE = 'You are not authorized to register IGSNs.';

    public function authorize(): bool
    {
        return $this->user()?->can('register-doi') === true;
    }

    #[\Override]
    protected function failedAuthorization(): never
    {
        throw new AuthorizationException(self::UNAUTHORIZED_MESSAGE);
    }

    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return ['parent_approval' => ['nullable', 'string', 'size:48', 'alpha_num:ascii']];
    }

    public function parentApproval(): ?string
    {
        /** @var string|null $approval */
        $approval = $this->validated('parent_approval');

        return $approval;
    }
}
